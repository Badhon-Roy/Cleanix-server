import { Types } from 'mongoose';
import AppError from '../../errors/AppError';
import { ITeam } from './team.interface';
import { Team } from './team.model';
import { User } from '../user/user.model';
import { Cleaner } from '../cleaner/cleaner.model';
import { TeamAssignment } from '../teamAssignment/teamAssignment.model';
import { Review } from '../review/review.model';
import { LeaderAppointmentService } from '../leaderAppointment/leaderAppointment.service';

const createTeamInDB = async (payload: ITeam) => {
  const isTeamCodeExists = await Team.findOne({ teamCode: payload.teamCode, isDeleted: false });
  if (isTeamCodeExists) {
    throw new AppError(400, `Team code '${payload.teamCode}' already exists`);
  }

  // Validation: Team Name must be unique
  if (payload.teamName) {
    const isTeamNameExists = await Team.findOne({
      teamName: { $regex: new RegExp(`^${payload.teamName.trim()}$`, 'i') },
      isDeleted: false,
    });
    if (isTeamNameExists) {
      throw new AppError(400, `Team name '${payload.teamName}' already exists`);
    }
  }

  // Validation: Total commission split must equal 100%
  const totalSplit = (Number(payload.commissionRate) || 0) + (Number(payload.cleanerPoolShare) || 0) + (Number(payload.adminShare) || 0);
  if (totalSplit !== 100) {
    throw new AppError(400, `Commission split must equal 100% (Current: ${totalSplit}%)`);
  }

  // Validation: A cleaner can be the Team Leader of ONLY ONE team squad!
  if (payload.leader) {
    const existingLeaderTeam = await Team.findOne({
      leader: payload.leader,
      isDeleted: false,
    });
    if (existingLeaderTeam) {
      throw new AppError(
        400,
        `Cleaner is already assigned as leader to squad '${existingLeaderTeam.teamCode}'`
      );
    }
  }

  // Validation: A cleaner can be assigned to ONLY ONE active team squad!
  if (payload.members && payload.members.length > 0) {
    for (const memberId of payload.members) {
      const existingMemberTeam = await Team.findOne({
        isDeleted: false,
        $or: [{ members: memberId }, { leader: memberId }],
      });
      if (existingMemberTeam) {
        throw new AppError(
          400,
          `Cleaner is already assigned to squad '${existingMemberTeam.teamCode}'`
        );
      }
    }
  }

  // Ensure Team Leader cannot be included as a squad cleaner member
  if (payload.leader && payload.members) {
    const leaderIdStr = payload.leader.toString();
    const isLeaderInMembers = payload.members.some(
      (m) => m.toString() === leaderIdStr
    );
    if (isLeaderInMembers) {
      throw new AppError(400, 'Team Leader cannot be selected as a squad cleaner');
    }
  }

  payload.leaderRequestStatus = 'PENDING';
  payload.status = 'INACTIVE'; // Team squad cannot be ACTIVE until Team Leader accepts request
  const team = await Team.create(payload);

  if (team.leader) {
    await LeaderAppointmentService.syncAppointmentOnTeamChange(
      team._id.toString(),
      team.leader.toString(),
    );
  }

  return team;
};

const getAllTeamsFromDB = async (
  query: Record<string, unknown>,
  jwtUser?: { id: string; role: string; email: string },
) => {
  // Auto-sanitize legacy documents in database: teams where leaderRequestStatus is not ACCEPTED must be INACTIVE
  await Team.updateMany(
    { isDeleted: false, leaderRequestStatus: { $ne: 'ACCEPTED' }, status: 'ACTIVE' },
    { $set: { status: 'INACTIVE' } }
  );

  const filter: Record<string, unknown> = { isDeleted: false };

  if (query.status === 'ACTIVE' || query.activeOnly === 'true') {
    filter.status = 'ACTIVE';
    filter.leaderRequestStatus = 'ACCEPTED';
  } else if (query.status) {
    filter.status = query.status;
  }

  if (query.zone) filter.zone = query.zone;

  // Strict Authorization & Data Isolation:
  // If user is a TEAM_LEADER, restrict results ONLY to their own assigned team squad.
  if (jwtUser && jwtUser.role === 'TEAM_LEADER') {
    filter.leader = jwtUser.id;
  } else if (jwtUser && jwtUser.role === 'CLEANER') {
    filter.$or = [{ leader: jwtUser.id }, { members: jwtUser.id }];
  }

  const teams = await Team.find(filter)
    .populate('leader', 'name email phone role status')
    .populate('members', 'name email phone role status')
    .populate('zone', 'zoneName district areasIncluded')
    .sort({ createdAt: -1 });

  const enrichedTeams = await Promise.all(
    teams.map((t) => enrichTeamWithCleanerDuty(t))
  );

  return enrichedTeams;
};

const enrichTeamWithCleanerDuty = async (teamDoc: any) => {
  const teamObj = typeof teamDoc.toObject === 'function' ? teamDoc.toObject() : { ...teamDoc };

  const memberUserIds: string[] = [];
  if (Array.isArray(teamObj.members)) {
    teamObj.members.forEach((m: any) => {
      const uId = m._id ? m._id.toString() : m.toString();
      if (uId) memberUserIds.push(uId);
    });
  }
  if (teamObj.leader) {
    const lId = (teamObj.leader as any)._id ? (teamObj.leader as any)._id.toString() : teamObj.leader.toString();
    if (lId) memberUserIds.push(lId);
  }

  if (memberUserIds.length === 0) return teamObj;

  const cleaners = await Cleaner.find({
    $or: [{ user: { $in: memberUserIds } }, { _id: { $in: memberUserIds } }],
  });

  const cleanerMap = new Map<string, any>();
  cleaners.forEach((c) => {
    if (c.user) cleanerMap.set(c.user.toString(), c);
    if (c._id) cleanerMap.set(c._id.toString(), c);
  });

  if (Array.isArray(teamObj.members)) {
    teamObj.members = teamObj.members.map((m: any) => {
      const uId = m._id ? m._id.toString() : m.toString();
      const cProf = cleanerMap.get(uId);
      return {
        _id: uId,
        id: uId,
        name: m.name || cProf?.name || 'Cleaner Staff',
        email: m.email || cProf?.email || '',
        phone: m.phone || cProf?.phone || '',
        role: m.role || 'CLEANER',
        status: m.status || 'APPROVED',
        dutyStatus: cProf?.dutyStatus || 'OFF_DUTY',
        dutyStartedAt: cProf?.dutyStartedAt || null,
        dutyEndedAt: cProf?.dutyEndedAt || null,
        totalDutyMinutes: cProf?.totalDutyMinutes || 0,
        rating: cProf?.rating ?? 5.0,
        completedJobs: cProf?.totalJobsDone ?? 0,
        singleTeamVerified: true,
      };
    });
  }

  if (teamObj.leader) {
    const lId = (teamObj.leader as any)._id ? (teamObj.leader as any)._id.toString() : teamObj.leader.toString();
    const lProf = cleanerMap.get(lId);
    if (lProf) {
      teamObj.leader.dutyStatus = lProf.dutyStatus || 'OFF_DUTY';
      teamObj.leader.dutyStartedAt = lProf.dutyStartedAt || null;
      teamObj.leader.dutyEndedAt = lProf.dutyEndedAt || null;
      teamObj.leader.totalDutyMinutes = lProf.totalDutyMinutes || 0;
      teamObj.leader.rating = lProf.rating ?? 5.0;
    }
  }

  // Calculate Backend Dashboard Stats for Team Leader
  const teamId = teamObj._id;
  const assignments = await TeamAssignment.find({
    team: teamId,
    isDeleted: false,
  });

  const totalAssignedJobs = assignments.length;
  const completedAssignments = assignments.filter((a) => a.status === 'COMPLETED');
  const completedJobsCount = completedAssignments.length;

  // Pending dispatch jobs: jobs where no cleaners are assigned yet or not completed
  const pendingDispatchCount = assignments.filter(
    (a) =>
      (!a.assignedCleaners || a.assignedCleaners.length === 0) &&
      a.status !== 'COMPLETED' &&
      a.status !== 'CANCELLED',
  ).length;

  // Real 10% Leader Commission Wallet: sum of leaderCommission for COMPLETED jobs ONLY!
  const leaderCommissionWallet = completedAssignments.reduce(
    (sum, a) => sum + (Number(a.leaderCommission) || 0),
    0,
  );

  // Cleaner Pool Total Earned for COMPLETED jobs
  const cleanerPoolEarnings = completedAssignments.reduce(
    (sum, a) => sum + (Number(a.cleanerPoolPayout) || 0),
    0,
  );

  // Pending / estimated commission from active jobs
  const activeAssignments = assignments.filter(
    (a) => a.status !== 'COMPLETED' && a.status !== 'CANCELLED',
  );

  const pendingLeaderCommission = activeAssignments.reduce(
    (sum, a) => sum + (Number(a.leaderCommission) || 0),
    0,
  );

  // Active on duty members count
  const activeOnDutyCount = Array.isArray(teamObj.members)
    ? teamObj.members.filter(
        (m: any) => m.dutyStatus === 'ON_DUTY' || m.dutyStatus === 'IN_SERVICE',
      ).length
    : 0;

  // Per-member earnings calculation so Team Leader can see each member's earnings from squad jobs
  if (Array.isArray(teamObj.members)) {
    teamObj.members = teamObj.members.map((m: any) => {
      const mCleanerId = String(m._id || m.id);
      const memberCompleted = completedAssignments.filter((a) =>
        a.assignedCleaners?.some((cId: any) => String(cId._id || cId) === mCleanerId),
      );
      const memberEarned = memberCompleted.reduce((sum, a) => {
        const cleanerCount = a.assignedCleaners?.length || 1;
        return sum + Math.round((Number(a.cleanerPoolPayout) || 0) / cleanerCount);
      }, 0);
      return {
        ...m,
        totalEarned: memberEarned,
        completedJobs: memberCompleted.length,
      };
    });
  }

  // Reviews for this squad
  const bookingIds = assignments.map((a) => a.booking).filter(Boolean);
  const reviews = await Review.find({ booking: { $in: bookingIds } });
  let averageTeamRating = '5.0';
  if (reviews.length > 0) {
    const avg = reviews.reduce((sum, r) => sum + (Number(r.rating) || 5), 0) / reviews.length;
    averageTeamRating = avg.toFixed(1);
  } else if (teamObj.rating) {
    averageTeamRating = Number(teamObj.rating).toFixed(1);
  }

  teamObj.dashboardStats = {
    teamMembersCount: Array.isArray(teamObj.members) ? teamObj.members.length : 0,
    activeOnDutyCount,
    pendingDispatchCount,
    leaderCommissionWallet,
    pendingLeaderCommission,
    cleanerPoolEarnings,
    totalAssignedJobs,
    completedJobsCount,
    averageTeamRating,
    totalReviewsCount: reviews.length,
  };

  return teamObj;
};

const getTeamByIdFromDB = async (
  id: string,
  jwtUser?: { id: string; role: string; email: string },
) => {
  let queryObj: Record<string, unknown> = { isDeleted: false };

  if (Types.ObjectId.isValid(id)) {
    queryObj._id = id;
  } else {
    const formattedName = id.replace(/-/g, ' ');
    queryObj.$or = [
      { teamCode: id },
      { teamName: { $regex: new RegExp(`^${formattedName}$`, 'i') } },
    ];
  }

  const team = await Team.findOne(queryObj)
    .populate('leader', 'name email phone role status')
    .populate('members', 'name email phone role status')
    .populate('zone', 'zoneName district areasIncluded');

  if (!team) {
    throw new AppError(404, 'Team squad not found');
  }

  // Strict Data Isolation Check for Team Leader:
  if (jwtUser && jwtUser.role === 'TEAM_LEADER') {
    const leaderUserObjId =
      (team.leader as any)?._id?.toString() || team.leader?.toString();

    // Check cleaner profile ID if leader field points to cleaner ID
    const cleanerProfile = await Cleaner.findOne({ user: jwtUser.id });
    const cleanerId = cleanerProfile?._id?.toString();

    const isMatch =
      leaderUserObjId === jwtUser.id ||
      (cleanerId && leaderUserObjId === cleanerId);

    if (!isMatch) {
      throw new AppError(
        403,
        'Forbidden! As a Team Leader, you are strictly limited to your own team dashboard.',
      );
    }
  }

  return enrichTeamWithCleanerDuty(team);
};

const updateTeamInDB = async (id: string, payload: Partial<ITeam>) => {
  const team = await Team.findById(id);
  if (!team || team.isDeleted) {
    throw new AppError(404, 'Team squad not found');
  }

  // Validation: Team Name must be unique
  if (payload.teamName) {
    const isTeamNameExists = await Team.findOne({
      _id: { $ne: id },
      teamName: { $regex: new RegExp(`^${payload.teamName.trim()}$`, 'i') },
      isDeleted: false,
    });
    if (isTeamNameExists) {
      throw new AppError(400, `Team name '${payload.teamName}' already exists`);
    }
  }

  const targetCommissionRate = payload.commissionRate !== undefined ? payload.commissionRate : team.commissionRate;
  const targetCleanerPool = payload.cleanerPoolShare !== undefined ? payload.cleanerPoolShare : team.cleanerPoolShare;
  const targetAdminShare = payload.adminShare !== undefined ? payload.adminShare : team.adminShare;

  const totalSplit = Number(targetCommissionRate) + Number(targetCleanerPool) + Number(targetAdminShare);
  if (totalSplit !== 100) {
    throw new AppError(400, `Commission split must equal 100% (Current: ${totalSplit}%)`);
  }

  const targetLeader = payload.leader || team.leader;

  // If leader is changing, reset leaderRequestStatus to PENDING and status to INACTIVE
  if (payload.leader && payload.leader.toString() !== team.leader.toString()) {
    payload.leaderRequestStatus = 'PENDING';
    payload.status = 'INACTIVE';
  }

  const effectiveLeaderRequestStatus = payload.leaderRequestStatus || team.leaderRequestStatus || 'PENDING';

  if (payload.status === 'ACTIVE' && effectiveLeaderRequestStatus !== 'ACCEPTED') {
    throw new AppError(
      400,
      'Team squad cannot be set to ACTIVE until the assigned Team Leader accepts the invitation request!'
    );
  }

  if (effectiveLeaderRequestStatus !== 'ACCEPTED') {
    payload.status = 'INACTIVE';
  }

  // Validation: A cleaner can be the Team Leader of ONLY ONE team squad!
  if (targetLeader) {
    const existingLeaderTeam = await Team.findOne({
      _id: { $ne: id },
      leader: targetLeader,
      isDeleted: false,
    });
    if (existingLeaderTeam) {
      throw new AppError(
        400,
        `Cleaner is already assigned as leader to squad '${existingLeaderTeam.teamCode}'`
      );
    }
  }

  const targetMembers = payload.members || team.members;

  // Validation: A cleaner can be assigned to ONLY ONE active team squad!
  if (targetMembers && targetMembers.length > 0) {
    for (const memberId of targetMembers) {
      const existingMemberTeam = await Team.findOne({
        _id: { $ne: id },
        isDeleted: false,
        $or: [{ members: memberId }, { leader: memberId }],
      });
      if (existingMemberTeam) {
        throw new AppError(
          400,
          `Cleaner is already assigned to squad '${existingMemberTeam.teamCode}'`
        );
      }
    }
  }

  if (targetLeader && targetMembers) {
    const leaderIdStr = targetLeader.toString();
    const isLeaderInMembers = targetMembers.some(
      (m) => m.toString() === leaderIdStr
    );
    if (isLeaderInMembers) {
      throw new AppError(400, 'Team Leader cannot be selected as a squad cleaner');
    }
  }

  const updatedTeam = await Team.findByIdAndUpdate(id, payload, {
    new: true,
    runValidators: true,
  })
    .populate('leader', 'name email phone role status')
    .populate('members', 'name email phone role status')
    .populate('zone', 'zoneName district areasIncluded');

  if (updatedTeam && updatedTeam.leader && payload.leader) {
    await LeaderAppointmentService.syncAppointmentOnTeamChange(
      updatedTeam._id.toString(),
      updatedTeam.leader._id ? updatedTeam.leader._id.toString() : updatedTeam.leader.toString(),
    );
  }

  return updatedTeam;
};

const respondLeaderRequestInDB = async (
  teamId: string,
  userId: string,
  action: 'ACCEPT' | 'DECLINE'
) => {
  const team = await Team.findById(teamId);
  if (!team || team.isDeleted) {
    throw new AppError(404, 'Team squad not found');
  }

  // Check if current user is the assigned leader
  const cleanerProfile = await Cleaner.findOne({ user: userId });
  const cleanerId = cleanerProfile?._id?.toString();

  const isMatch =
    team.leader.toString() === userId.toString() ||
    (cleanerId && team.leader.toString() === cleanerId);

  if (!isMatch) {
    throw new AppError(403, 'You are not the assigned leader of this team squad');
  }

  if (action === 'ACCEPT') {
    team.leaderRequestStatus = 'ACCEPTED';
    team.status = 'ACTIVE';
    await team.save();

    // Promote User Role to 'TEAM_LEADER'
    await User.findByIdAndUpdate(userId, { role: 'TEAM_LEADER' });
  } else {
    team.leaderRequestStatus = 'DECLINED';
    team.status = 'INACTIVE';
    await team.save();
  }

  const updatedTeam = await Team.findById(teamId)
    .populate('leader', 'name email phone role status')
    .populate('members', 'name email phone role status')
    .populate('zone', 'zoneName district areasIncluded');

  return updatedTeam;
};

const deleteTeamFromDB = async (id: string) => {
  const team = await Team.findById(id);
  if (!team || team.isDeleted) {
    throw new AppError(404, 'Team squad not found');
  }

  const deletedTeam = await Team.findByIdAndUpdate(
    id,
    { isDeleted: true, status: 'INACTIVE' },
    { new: true }
  );

  return deletedTeam;
};

export const TeamService = {
  createTeamInDB,
  getAllTeamsFromDB,
  getTeamByIdFromDB,
  updateTeamInDB,
  respondLeaderRequestInDB,
  deleteTeamFromDB,
};
