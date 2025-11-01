import { Router } from 'express';
import { LeadController } from '../controllers/lead';
import { authenticate } from '../middleware/auth';
import { adminAuthenticate, adminRateLimit } from '../middleware/adminAuth';
import { superAdminBypass } from '../middleware/superAdminAuth';
import rateLimit from 'express-rate-limit';

const router = Router();

// Rate limiting for lead endpoints
const leadRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 50, // 50 requests per 5 minutes
  message: {
    success: false,
    message: 'Too many lead requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
});

const marketerLeadRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 10, // 10 requests per minute for marketers
  message: {
    success: false,
    message: 'Too many lead requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
});

const adminLeadRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 100, // 100 requests per minute for admins
  message: {
    success: false,
    message: 'Too many admin lead requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// Apply authentication to all routes
router.use(authenticate);

// Marketer routes (require authentication but not admin)
router.post('/request', marketerLeadRateLimit, LeadController.requestLeads);
router.post('/mark-sent', marketerLeadRateLimit, LeadController.markEmailSent);
router.get('/assignments', marketerLeadRateLimit, LeadController.getMarketerAssignments);
router.get('/communications', marketerLeadRateLimit, LeadController.getMarketerCommunications);
router.get('/available/:productId', marketerLeadRateLimit, LeadController.getAvailableLeadCount);
router.put('/extend/:assignmentId', marketerLeadRateLimit, LeadController.extendAssignmentExpiration);

// Admin routes (require admin authentication)
// Lead upload and management (Admin only)
router.post('/upload', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.uploadLeads);
router.post('/upload-csv-content', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.uploadLeadsFromCsvContent);
router.post('/fix-product-ids', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.fixLeadProductIds);
router.get('/product/:productId', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.getLeadsForProduct);
router.get('/stats/:productId', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.getLeadStats);
router.get('/stats', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.getComprehensiveStats);

// Lead tracking and history (Admin only)
router.get('/assignment-history/:leadId', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.getLeadAssignmentHistory);
router.get('/communication-history/:leadId', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.getLeadCommunicationHistory);
router.get('/tracking-report', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.getTrackingReport);
router.get('/contactability/:leadId/:productId', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.checkLeadContactability);

// Assignment management (Admin only)
router.post('/release-expired', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.releaseExpiredAssignments);
router.get('/expiring', superAdminBypass, adminAuthenticate, adminLeadRateLimit, LeadController.getExpiringAssignments);

// General lead routes (with basic rate limiting)
router.use(leadRateLimit);

export default router;