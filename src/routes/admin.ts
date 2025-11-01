import { Router } from 'express';
import { AdminController } from '../controllers/admin';
import { AdminSignupController } from '../controllers/adminSignup';
import { chatController } from '../controllers/chat';
import { LeadController } from '../controllers/lead';
import { authenticate } from '../middleware/auth';
import { adminAuthenticate, adminRateLimit, logAdminActivity, requireAdminMFA } from '../middleware/adminAuth';
import { superAdminBypass, checkSuperAdminStatus, logSuperAdminAction } from '../middleware/superAdminAuth';

const router = Router();

// All admin routes require authentication and admin role
// Super admin bypass is checked first, then regular authentication
router.use(superAdminBypass);
router.use(authenticate);
router.use(checkSuperAdminStatus);
router.use(adminAuthenticate);
router.use(adminRateLimit(200, 15 * 60 * 1000)); // 200 requests per 15 minutes
router.use(logAdminActivity);
router.use(logSuperAdminAction);

// Dashboard and Analytics
router.get('/dashboard/stats', AdminController.getDashboardStats);
router.get('/activity-logs', AdminController.getActivityLogs);
router.get('/activity-logs/export', AdminController.exportActivityLogs);
router.get('/audit/stats', AdminController.getAuditStats);

// User Management
router.get('/users', AdminController.getAllUsers);
router.get('/users/:userId', AdminController.getUserDetails);
router.put('/users/:userId/status', /*requireAdminMFA,*/ AdminController.updateUserStatus);
router.post('/users/bulk-action', /*requireAdminMFA,*/ AdminController.bulkUserAction);

// KYC Management
router.get('/users/:userId/kyc', AdminController.getKYCDocuments);
router.put('/users/:userId/kyc/status', /*requireAdminMFA,*/ AdminController.updateKYCStatus);
router.put('/users/:userId/kyc/documents/:documentId', AdminController.reviewKYCDocument);
router.get('/users/:userId/kyc/documents/:documentId/download', AdminController.downloadKYCDocument);

// Product Management
router.get('/products', AdminController.getAllProductsAdmin);
router.post('/products', AdminController.createProductAdmin); // Temporarily removed requireAdminMFA for development
router.put('/products/:productId', AdminController.updateProductAdmin); // Temporarily removed requireAdminMFA for development
router.delete('/products/:productId', AdminController.deleteProductAdmin); // Temporarily removed requireAdminMFA for development
router.get('/products/:productId/performance', AdminController.getProductPerformance);

// Commission Management
router.get('/commissions', AdminController.getAllCommissionsAdmin);
router.put('/commissions/:commissionId/status', AdminController.updateCommissionStatus); // Temporarily removed requireAdminMFA for development
router.post('/commissions/bulk-update', AdminController.bulkUpdateCommissions); // Temporarily removed requireAdminMFA for development

// Payout Management
router.get('/payouts', AdminController.getAllPayoutsAdmin);
router.put('/payouts/:payoutId/status', /*requireAdminMFA,*/ AdminController.updatePayoutStatusAdmin);
router.post('/payouts/bulk-process', /*requireAdminMFA,*/ AdminController.bulkProcessPayoutsAdmin);
router.get('/payouts/stats', AdminController.getPayoutStats);
router.get('/payouts/export', AdminController.exportPayoutReport);

// Signup Link Management
router.post('/signup-links', AdminSignupController.createSignupLink);
router.get('/signup-links', AdminSignupController.getSignupLinks);
router.get('/signup-links/stats', AdminSignupController.getSignupLinkStats);
router.get('/signup-links/:linkId', AdminSignupController.getSignupLinkById);
router.put('/signup-links/:linkId/revoke', AdminSignupController.revokeSignupLink);

// Chat Management
router.get('/chat/sessions', chatController.getActiveSessions);
router.post('/chat/assign-session', chatController.assignSession);
router.post('/chat/close-session', chatController.closeSession);
router.get('/chat/statistics', chatController.getStatistics);
router.get('/chat/search', chatController.searchMessages);
router.post('/chat/cleanup', chatController.cleanupSessions);

// Lead Management
router.post('/leads/upload', LeadController.uploadLeads);
router.get('/leads/product/:productId', LeadController.getLeadsForProduct);
router.get('/leads/stats/:productId', LeadController.getLeadStats);
router.get('/leads/stats', LeadController.getComprehensiveStats);
router.get('/leads/assignment-history/:leadId', LeadController.getLeadAssignmentHistory);
router.get('/leads/communication-history/:leadId', LeadController.getLeadCommunicationHistory);
router.get('/leads/tracking-report', LeadController.getTrackingReport);
router.get('/leads/contactability/:leadId/:productId', LeadController.checkLeadContactability);
router.post('/leads/release-expired', LeadController.releaseExpiredAssignments);
router.get('/leads/expiring', LeadController.getExpiringAssignments);

// Super Admin Management (requires super admin access)
router.post('/super-admin/admin-accounts', AdminController.createAdminAccount);
router.get('/super-admin/admin-accounts', AdminController.getAllAdminAccounts);
router.put('/super-admin/admin-accounts/:adminId', AdminController.updateAdminAccount);
router.delete('/super-admin/admin-accounts/:adminId', AdminController.deleteAdminAccount);
router.get('/super-admin/stats', AdminController.getSuperAdminStats);

export default router;