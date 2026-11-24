import { Router } from 'express';
import { AuthRoutes } from '../modules/auth/auth.route';
import { CustomerRoutes } from '../modules/customer/customer.route';
import { LocationRoutes } from '../modules/location/location.route';
import { BookingRoutes } from '../modules/booking/booking.route';
import { AddonRoutes } from '../modules/addon/addon.route';
import { ServiceCategoryRoutes } from '../modules/servicecategory/servicecategory.route';
import { TeamRoutes } from '../modules/team/team.route';
import { CleanerRoutes } from '../modules/cleaner/cleaner.route';
import { CoverageRoutes } from '../modules/coverage/coverage.route';
import { LeaderAppointmentRoutes } from '../modules/leaderAppointment/leaderAppointment.route';
import { TeamAssignmentRoutes } from '../modules/teamAssignment/teamAssignment.route';
import { CMSRoutes } from '../modules/cms/cms.route';
import { BlogRoutes } from '../modules/blog/blog.route';
import { ProjectRoutes } from '../modules/project/project.route';
import { ContactRoutes } from '../modules/contact/contact.route';
import { PlanRoutes } from '../modules/plan/plan.route';
import { GalleryRoutes } from '../modules/gallery/gallery.route';
import { SubscriptionRoutes } from '../modules/subscription/subscription.route';
import { ReviewRoutes } from '../modules/review/review.route';
import { UploadRoutes } from '../modules/upload/upload.route';

const router = Router();

const moduleRoutes = [
  {
    path: '/auth',
    route: AuthRoutes,
  },
  {
    path: '/customers',
    route: CustomerRoutes,
  },
  {
    path: '/locations',
    route: LocationRoutes,
  },
  {
    path: '/bookings',
    route: BookingRoutes,
  },
  {
    path: '/reviews',
    route: ReviewRoutes,
  },
  {
    path: '/subscriptions',
    route: SubscriptionRoutes,
  },
  {
    path: '/addons',
    route: AddonRoutes,
  },
  {
    path: '/services',
    route: ServiceCategoryRoutes,
  },
  {
    path: '/teams',
    route: TeamRoutes,
  },
  {
    path: '/cleaners',
    route: CleanerRoutes,
  },
  {
    path: '/coverage',
    route: CoverageRoutes,
  },
  {
    path: '/leader-appointments',
    route: LeaderAppointmentRoutes,
  },
  {
    path: '/team-assignments',
    route: TeamAssignmentRoutes,
  },
  {
    path: '/cms',
    route: CMSRoutes,
  },
  {
    path: '/blogs',
    route: BlogRoutes,
  },
  {
    path: '/projects',
    route: ProjectRoutes,
  },
  {
    path: '/contacts',
    route: ContactRoutes,
  },
  {
    path: '/plans',
    route: PlanRoutes,
  },
  {
    path: '/gallery',
    route: GalleryRoutes,
  },
  {
    path: '/upload',
    route: UploadRoutes,
  },
];

moduleRoutes.forEach((route) => router.use(route.path, route.route));

export default router;
