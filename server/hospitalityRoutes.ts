import type { Express } from 'express';
import { mountPublicGuestOrdersRoutes } from './hospitality/publicGuestOrdersRoutes';
import { mountPublicPagerAndTableRoutes } from './hospitality/publicPagerAndTableRoutes';
import { mountStaffPagerAndFloorRoutes } from './hospitality/staffPagerAndFloorRoutes';
import { mountSmartTagsAndAnalyticsRoutes } from './hospitality/smartTagsAndAnalyticsRoutes';
import { mountOrdersTeamAndTenantRoutes } from './hospitality/ordersTeamAndTenantRoutes';
import { mountTeamAndRbacRoutes } from './hospitality/teamAndRbacRoutes';
import { mountTenantBranchesAndPortfolioRoutes } from './hospitality/tenantBranchesAndPortfolioRoutes';
import { mountPlatformSettingsRoutes } from './hospitality/platformSettingsRoutes';
import { mountSuperAdminLifecycleRoutes } from './hospitality/superAdminLifecycleRoutes';
import { mountTableCompanionRoutes } from './hospitality/tableCompanionRoutes';
import { mountOnboardingRoutes } from './hospitality/onboardingRoutes';
import { mountMenuCsvAndPromoRoutes } from './hospitality/menuCsvAndPromoRoutes';
import { mountPosDomainsAndSaasRoutes } from './hospitality/posDomainsAndSaasRoutes';

export function mountHospitalityRoutes(app: Express) {
  mountPlatformSettingsRoutes(app);
  mountSuperAdminLifecycleRoutes(app);
  mountOnboardingRoutes(app);
  mountMenuCsvAndPromoRoutes(app);
  mountPosDomainsAndSaasRoutes(app);
  mountPublicGuestOrdersRoutes(app);
  mountPublicPagerAndTableRoutes(app);
  mountTableCompanionRoutes(app);
  mountStaffPagerAndFloorRoutes(app);
  mountSmartTagsAndAnalyticsRoutes(app);
  mountOrdersTeamAndTenantRoutes(app);
  mountTeamAndRbacRoutes(app);
  mountTenantBranchesAndPortfolioRoutes(app);
}
