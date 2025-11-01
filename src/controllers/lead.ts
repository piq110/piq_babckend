import { Request, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { LeadService, LeadContactData, LeadSearchOptions } from '../services/lead';
import { EmailTrackingService, EmailSentData } from '../services/lead/emailTrackingService';
import { logger } from '../utils/logger';
import Joi from 'joi';
import multer from 'multer';

// Validation schemas
const uploadLeadsSchema = Joi.object({
  productId: Joi.string().required().messages({
    'any.required': 'Product ID is required'
  }),
  leads: Joi.array().items(
    Joi.object({
      email: Joi.string().email().required().messages({
        'string.email': 'Valid email address is required',
        'any.required': 'Email is required'
      }),
      firstName: Joi.string().trim().max(100).optional(),
      lastName: Joi.string().trim().max(100).optional(),
      phone: Joi.string().trim().max(20).optional(),
      company: Joi.string().trim().max(200).optional(),
      metadata: Joi.object().optional()
    })
  ).min(1).required().messages({
    'array.min': 'At least one lead is required',
    'any.required': 'Leads array is required'
  })
});

const requestLeadsSchema = Joi.object({
  productId: Joi.string().required().messages({
    'any.required': 'Product ID is required'
  }),
  count: Joi.number().integer().min(1).max(100).required().messages({
    'number.min': 'Count must be at least 1',
    'number.max': 'Cannot request more than 100 leads at once',
    'any.required': 'Lead count is required'
  }),
  availabilityHours: Joi.number().integer().min(1).max(168).default(24).messages({
    'number.min': 'Availability period must be at least 1 hour',
    'number.max': 'Availability period cannot exceed 168 hours (1 week)'
  })
});

const markEmailSentSchema = Joi.object({
  assignmentId: Joi.string().required().messages({
    'any.required': 'Assignment ID is required'
  }),
  emailSubject: Joi.string().trim().max(200).optional(),
  campaignId: Joi.string().trim().max(100).optional(),
  metadata: Joi.object().optional()
});

const querySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(10),
  sortBy: Joi.string().valid('email', 'firstName', 'lastName', 'company', 'uploadedAt', 'createdAt').default('uploadedAt'),
  sortOrder: Joi.string().valid('asc', 'desc').default('desc'),
  productId: Joi.string().optional(),
  isActive: Joi.boolean().optional(),
  search: Joi.string().optional(),
  uploadedBy: Joi.string().optional()
});

// Configure multer for CSV file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: (req, file, cb) => {
    // Allow CSV files, but don't fail if no file is provided
    if (!file) {
      cb(null, false); // No file is okay
    } else if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) {
      cb(null, true);
    } else {
      cb(new Error('Only CSV files are allowed'));
    }
  }
});

export class LeadController {
  /**
   * Upload leads for a specific product (Admin only)
   * Handles both JSON and CSV uploads
   */
  static uploadLeads = [
    upload.any(), // This will handle any FormData, including files and text fields
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const adminId = req.user!._id.toString();
        let leads: LeadContactData[] = [];
        let productId: string;

        logger.info('Upload leads request received', {
          hasFiles: !!req.files && Array.isArray(req.files) && req.files.length > 0,
          filesCount: req.files ? (Array.isArray(req.files) ? req.files.length : 0) : 0,
          bodyKeys: Object.keys(req.body),
          contentType: req.headers['content-type'],
          productId: req.body.productId,
          hasLeadsData: !!req.body.leads,
          leadsDataType: typeof req.body.leads,
          leadsDataLength: req.body.leads ? req.body.leads.length : 0,
          requestMethod: req.method,
          requestUrl: req.url,
          userAgent: req.headers['user-agent']
        });

        // Log file details if present
        if (req.files && Array.isArray(req.files)) {
          req.files.forEach((file: any, index: number) => {
            logger.info(`File ${index}:`, {
              fieldname: file.fieldname,
              originalname: file.originalname,
              mimetype: file.mimetype,
              size: file.size
            });
          });
        }

        // Handle CSV file upload
        const csvFile = req.files && Array.isArray(req.files) ? req.files.find((f: any) => f.fieldname === 'csvFile') : null;
        
        // Debug: Log all files received
        if (req.files && Array.isArray(req.files)) {
          logger.info('All files received:', req.files.map((f: any) => ({
            fieldname: f.fieldname,
            originalname: f.originalname,
            size: f.size,
            mimetype: f.mimetype
          })));
        } else {
          logger.info('No files received or files is not an array:', {
            files: req.files,
            filesType: typeof req.files,
            isArray: Array.isArray(req.files)
          });
        }
        
        logger.info('CSV file search result:', {
          csvFileFound: !!csvFile,
          csvFileName: csvFile?.originalname,
          csvFileSize: csvFile?.size
        });
        
        // If no csvFile found by fieldname, but we have files, use the first file
        const fileToProcess = csvFile || (req.files && Array.isArray(req.files) && req.files.length > 0 ? req.files[0] : null);
        
        if (fileToProcess) {
          logger.info('Processing file:', {
            fieldname: fileToProcess.fieldname,
            originalname: fileToProcess.originalname,
            size: fileToProcess.size,
            foundBy: csvFile ? 'fieldname' : 'first-file'
          });
          
          const csvData = fileToProcess.buffer.toString('utf-8');
          productId = req.body.productId;

          if (!productId) {
            return res.status(400).json({
              success: false,
              error: 'Product ID is required for CSV upload'
            });
          }

          // Validate CSV format
          const validation = LeadService.validateCsvFormat(csvData);
          if (!validation.isValid) {
            return res.status(400).json({
              success: false,
              error: 'Invalid CSV format',
              details: validation.errors
            });
          }

          // Parse CSV data
          leads = LeadService.parseCsvData(csvData);
        } else {
          // Handle JSON upload (sent as FormData)
          productId = req.body.productId;
          
          if (!productId) {
            return res.status(400).json({
              success: false,
              error: 'Product ID is required'
            });
          }

          // Parse leads from FormData
          if (req.body.leads) {
            try {
              const leadsData = JSON.parse(req.body.leads);
              const { error, value } = uploadLeadsSchema.validate({
                productId,
                leads: leadsData
              });
              
              if (error) {
                return res.status(400).json({
                  success: false,
                  error: 'Validation failed',
                  details: error.details.map(detail => ({
                    field: detail.path.join('.'),
                    message: detail.message
                  }))
                });
              }

              leads = value.leads;
            } catch (parseError) {
              return res.status(400).json({
                success: false,
                error: 'Invalid leads data format'
              });
            }
          } else {
            return res.status(400).json({
              success: false,
              error: 'Leads data is required'
            });
          }
        }

        if (leads.length === 0) {
          return res.status(400).json({
            success: false,
            error: 'No valid leads found to upload'
          });
        }

        // Upload leads
        const result = await LeadService.uploadLeads(productId, leads, adminId);

        res.status(201).json({
          success: true,
          message: 'Leads uploaded successfully',
          data: {
            uploaded: result.inserted,
            duplicates: result.duplicates,
            total: result.total,
            productId
          }
        });
      } catch (error: any) {
        logger.error('Upload leads error:', error);
        res.status(400).json({
          success: false,
          error: error.message || 'Failed to upload leads'
        });
      }
    }
  ];

  /**
   * Get leads for a specific product with pagination and filtering (Admin only)
   */
  static async getLeadsForProduct(req: AuthenticatedRequest, res: Response) {
    try {
      const { productId } = req.params;

      if (!productId) {
        return res.status(400).json({
          success: false,
          error: 'Product ID is required'
        });
      }

      // Validate query parameters
      const { error, value } = querySchema.validate(req.query);
      if (error) {
        return res.status(400).json({
          success: false,
          error: 'Invalid query parameters',
          details: error.details.map(detail => ({
            field: detail.path.join('.'),
            message: detail.message
          }))
        });
      }

      const options: LeadSearchOptions = {
        ...value,
        productId
      };

      const result = await LeadService.getLeadsForProduct(productId, options);

      res.json(result);
    } catch (error: any) {
      logger.error('Get leads for product error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch leads'
      });
    }
  }

  /**
   * Request leads for a specific product (Marketer only)
   */
  static async requestLeads(req: AuthenticatedRequest, res: Response) {
    try {
      const marketerId = req.user!._id.toString();

      // Validate request body
      const { error, value } = requestLeadsSchema.validate(req.body);
      if (error) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: error.details.map(detail => ({
            field: detail.path.join('.'),
            message: detail.message
          }))
        });
      }

      const { productId, count, availabilityHours } = value;

      // Assign leads to marketer
      const result = await LeadService.assignLeadsToMarketer(
        productId,
        marketerId,
        count,
        availabilityHours
      );

      if (result.assignedCount === 0) {
        return res.status(404).json({
          success: false,
          error: 'No available leads found for this product',
          data: {
            availableCount: result.availableCount,
            requestedCount: count
          }
        });
      }

      res.json({
        success: true,
        message: `Successfully assigned ${result.assignedCount} leads`,
        data: {
          assignedCount: result.assignedCount,
          requestedCount: count,
          availableCount: result.availableCount,
          assignments: result.assignments
        }
      });
    } catch (error: any) {
      logger.error('Request leads error:', error);
      res.status(400).json({
        success: false,
        error: error.message || 'Failed to request leads'
      });
    }
  }

  /**
   * Mark email as sent for a lead assignment (Marketer only)
   */
  static async markEmailSent(req: AuthenticatedRequest, res: Response) {
    try {
      const marketerId = req.user!._id.toString();

      // Validate request body
      const { error, value } = markEmailSentSchema.validate(req.body);
      if (error) {
        return res.status(400).json({
          success: false,
          error: 'Validation failed',
          details: error.details.map(detail => ({
            field: detail.path.join('.'),
            message: detail.message
          }))
        });
      }

      const emailSentData: EmailSentData = {
        ...value,
        marketerId
      };

      // Mark email as sent and record communication
      const result = await EmailTrackingService.markEmailSent(emailSentData);

      res.json({
        success: true,
        message: 'Email marked as sent successfully',
        data: {
          assignment: result.assignment,
          communication: result.communication
        }
      });
    } catch (error: any) {
      logger.error('Mark email sent error:', error);
      res.status(400).json({
        success: false,
        error: error.message || 'Failed to mark email as sent'
      });
    }
  }

  /**
   * Get lead statistics for a product (Admin only)
   */
  static async getLeadStats(req: AuthenticatedRequest, res: Response) {
    try {
      const { productId } = req.params;

      if (!productId) {
        return res.status(400).json({
          success: false,
          error: 'Product ID is required'
        });
      }

      const stats = await LeadService.getLeadStatsForProduct(productId);

      res.json({
        success: true,
        data: stats,
        message: 'Lead statistics retrieved successfully'
      });
    } catch (error: any) {
      logger.error('Get lead stats error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch lead statistics'
      });
    }
  }

  /**
   * Get comprehensive lead statistics for admin dashboard
   */
  static async getComprehensiveStats(req: AuthenticatedRequest, res: Response) {
    try {
      const adminId = req.user!.role === 'admin' ? req.user!._id.toString() : undefined;
      
      const stats = await LeadService.getComprehensiveLeadStats(adminId);

      res.json({
        success: true,
        data: stats,
        message: 'Comprehensive lead statistics retrieved successfully'
      });
    } catch (error: any) {
      logger.error('Get comprehensive stats error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch comprehensive statistics'
      });
    }
  }

  /**
   * Get marketer's assigned leads
   */
  static async getMarketerAssignments(req: AuthenticatedRequest, res: Response) {
    try {
      const marketerId = req.user!._id.toString();
      const { productId, isActive } = req.query;

      const assignments = await LeadService.getMarketerAssignments(
        marketerId,
        productId as string,
        isActive !== undefined ? isActive === 'true' : true
      );

      res.json({
        success: true,
        data: { assignments },
        message: 'Marketer assignments retrieved successfully'
      });
    } catch (error: any) {
      logger.error('Get marketer assignments error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch marketer assignments'
      });
    }
  }

  /**
   * Get available lead count for a product
   */
  static async getAvailableLeadCount(req: AuthenticatedRequest, res: Response) {
    try {
      const { productId } = req.params;
      const marketerId = req.user!._id.toString();

      if (!productId) {
        return res.status(400).json({
          success: false,
          error: 'Product ID is required'
        });
      }

      const availableLeads = await LeadService.getAvailableLeads(productId, marketerId);

      res.json({
        success: true,
        data: {
          productId,
          availableCount: availableLeads.length
        },
        message: 'Available lead count retrieved successfully'
      });
    } catch (error: any) {
      logger.error('Get available lead count error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch available lead count'
      });
    }
  }

  /**
   * Get lead assignment history for a specific lead (Admin only)
   */
  static async getLeadAssignmentHistory(req: AuthenticatedRequest, res: Response) {
    try {
      const { leadId } = req.params;

      if (!leadId) {
        return res.status(400).json({
          success: false,
          error: 'Lead ID is required'
        });
      }

      const history = await EmailTrackingService.getLeadAssignmentHistory(leadId);

      res.json({
        success: true,
        data: { history },
        message: 'Lead assignment history retrieved successfully'
      });
    } catch (error: any) {
      logger.error('Get lead assignment history error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch lead assignment history'
      });
    }
  }

  /**
   * Get lead communication history for a specific lead (Admin only)
   */
  static async getLeadCommunicationHistory(req: AuthenticatedRequest, res: Response) {
    try {
      const { leadId } = req.params;

      if (!leadId) {
        return res.status(400).json({
          success: false,
          error: 'Lead ID is required'
        });
      }

      const history = await EmailTrackingService.getLeadCommunicationHistory(leadId);

      res.json({
        success: true,
        data: { history },
        message: 'Lead communication history retrieved successfully'
      });
    } catch (error: any) {
      logger.error('Get lead communication history error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch lead communication history'
      });
    }
  }

  /**
   * Get marketer's communication history
   */
  static async getMarketerCommunications(req: AuthenticatedRequest, res: Response) {
    try {
      const marketerId = req.user!._id.toString();
      const { productId, limit, skip } = req.query;

      const communications = await EmailTrackingService.getMarketerCommunications(
        marketerId,
        productId as string,
        limit ? parseInt(limit as string) : undefined,
        skip ? parseInt(skip as string) : undefined
      );

      res.json({
        success: true,
        data: { communications },
        message: 'Marketer communications retrieved successfully'
      });
    } catch (error: any) {
      logger.error('Get marketer communications error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch marketer communications'
      });
    }
  }

  /**
   * Extend assignment expiration (Marketer only)
   */
  static async extendAssignmentExpiration(req: AuthenticatedRequest, res: Response) {
    try {
      const marketerId = req.user!._id.toString();
      const { assignmentId } = req.params;
      const { additionalHours } = req.body;

      if (!assignmentId) {
        return res.status(400).json({
          success: false,
          error: 'Assignment ID is required'
        });
      }

      if (!additionalHours || additionalHours < 1 || additionalHours > 168) {
        return res.status(400).json({
          success: false,
          error: 'Additional hours must be between 1 and 168'
        });
      }

      const assignment = await EmailTrackingService.extendAssignmentExpiration(
        assignmentId,
        marketerId,
        additionalHours
      );

      res.json({
        success: true,
        message: `Assignment extended by ${additionalHours} hours`,
        data: { assignment }
      });
    } catch (error: any) {
      logger.error('Extend assignment expiration error:', error);
      res.status(400).json({
        success: false,
        error: error.message || 'Failed to extend assignment expiration'
      });
    }
  }

  /**
   * Get tracking report for admin dashboard
   */
  static async getTrackingReport(req: AuthenticatedRequest, res: Response) {
    try {
      const { productId, dateFrom, dateTo } = req.query;

      const report = await EmailTrackingService.getTrackingReport(
        productId as string,
        dateFrom ? new Date(dateFrom as string) : undefined,
        dateTo ? new Date(dateTo as string) : undefined
      );

      res.json({
        success: true,
        data: { report },
        message: 'Tracking report retrieved successfully'
      });
    } catch (error: any) {
      logger.error('Get tracking report error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch tracking report'
      });
    }
  }

  /**
   * Check if a lead can be contacted for a product
   */
  static async checkLeadContactability(req: AuthenticatedRequest, res: Response) {
    try {
      const { leadId, productId } = req.params;

      if (!leadId || !productId) {
        return res.status(400).json({
          success: false,
          error: 'Lead ID and Product ID are required'
        });
      }

      const result = await EmailTrackingService.canContactLead(leadId, productId);

      res.json({
        success: true,
        data: result,
        message: 'Lead contactability check completed'
      });
    } catch (error: any) {
      logger.error('Check lead contactability error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to check lead contactability'
      });
    }
  }

  /**
   * Release expired assignments (Admin only - typically called by scheduled job)
   */
  static async releaseExpiredAssignments(req: AuthenticatedRequest, res: Response) {
    try {
      const result = await EmailTrackingService.releaseExpiredAssignments();

      res.json({
        success: true,
        message: `Released ${result.releasedCount} expired assignments`,
        data: result
      });
    } catch (error: any) {
      logger.error('Release expired assignments error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to release expired assignments'
      });
    }
  }

  /**
   * Get assignments that are about to expire (for notifications)
   */
  static async getExpiringAssignments(req: AuthenticatedRequest, res: Response) {
    try {
      const { hoursBeforeExpiry } = req.query;
      const hours = hoursBeforeExpiry ? parseInt(hoursBeforeExpiry as string) : 2;

      if (hours < 1 || hours > 24) {
        return res.status(400).json({
          success: false,
          error: 'Hours before expiry must be between 1 and 24'
        });
      }

      const assignments = await EmailTrackingService.getExpiringAssignments(hours);

      res.json({
        success: true,
        data: { assignments },
        message: 'Expiring assignments retrieved successfully'
      });
    } catch (error: any) {
      logger.error('Get expiring assignments error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch expiring assignments'
      });
    }
  }

  /**
   * Fix lead productIds (Admin only) - Utility endpoint
   */
  static async fixLeadProductIds(req: AuthenticatedRequest, res: Response) {
    try {
      const { fixLeadProductIds } = await import('../scripts/fixLeadProductIds');
      
      logger.info('Starting lead productId fix via API');
      await fixLeadProductIds();
      
      res.json({
        success: true,
        message: 'Lead productIds fixed successfully'
      });
    } catch (error: any) {
      logger.error('Fix lead productIds error:', error);
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to fix lead productIds'
      });
    }
  }

  /**
   * Upload leads via CSV content (Admin only) - Alternative endpoint
   */
  static async uploadLeadsFromCsvContent(req: AuthenticatedRequest, res: Response) {
    try {
      const adminId = req.user!._id.toString();
      const { productId, csvContent } = req.body;

      if (!productId) {
        return res.status(400).json({
          success: false,
          error: 'Product ID is required'
        });
      }

      if (!csvContent) {
        return res.status(400).json({
          success: false,
          error: 'CSV content is required'
        });
      }

      logger.info('CSV content upload received', {
        productId,
        contentLength: csvContent.length,
        adminId
      });

      // Validate CSV format
      const validation = LeadService.validateCsvFormat(csvContent);
      if (!validation.isValid) {
        return res.status(400).json({
          success: false,
          error: 'Invalid CSV format',
          details: validation.errors
        });
      }

      // Parse CSV data
      const leads = LeadService.parseCsvData(csvContent);

      if (leads.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'No valid leads found in CSV content'
        });
      }

      // Upload leads
      const result = await LeadService.uploadLeads(productId, leads, adminId);

      res.status(201).json({
        success: true,
        message: 'Leads uploaded successfully from CSV content',
        data: {
          uploaded: result.inserted,
          duplicates: result.duplicates,
          total: result.total,
          productId
        }
      });
    } catch (error: any) {
      logger.error('Upload leads from CSV content error:', error);
      res.status(400).json({
        success: false,
        error: error.message || 'Failed to upload leads from CSV content'
      });
    }
  }
}