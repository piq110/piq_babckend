import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { SignupLinkService, SignupLinkData, CreateSignupLinkOptions } from '../services/auth/signupLinkService';
import { AuditService } from '../services/audit';
import { logger } from '../utils/logger';
import Joi from 'joi';

// Validation schemas
const createSignupLinkSchema = Joi.object({
  email: Joi.string().email().required(),
  firstName: Joi.string().min(1).max(50).required(),
  lastName: Joi.string().min(1).max(50).required(),
  role: Joi.string().valid('marketer', 'admin').default('marketer'),
  expirationHours: Joi.number().min(1).max(168).default(72) // 1 hour to 7 days
});

const revokeSignupLinkSchema = Joi.object({
  reason: Joi.string().max(500).optional()
});

export class AdminSignupController {
  /**
   * Create a new signup link for user registration
   */
  static async createSignupLink(req: AuthenticatedRequest, res: Response) {
    try {
      // Validate request body
      const { error, value } = createSignupLinkSchema.validate(req.body);
      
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

      const { email, firstName, lastName, role, expirationHours } = value;

      // Prepare user data for signup link
      const userData: SignupLinkData = {
        email,
        firstName,
        lastName,
        role
      };

      const options: CreateSignupLinkOptions = {
        expirationHours
      };

      // Generate the signup link
      const result = await SignupLinkService.generateSignupLink(
        req.user!._id,
        userData,
        options
      );

      // Log the signup link creation
      await AuditService.logAction({
        adminId: req.user!._id,
        action: 'signup_link_created',
        resource: 'signup_link',
        resourceId: result.signupLink._id,
        details: {
          targetEmail: email,
          targetRole: role,
          expirationHours,
          expiresAt: result.signupLink.expiresAt
        },
        ...AuditService.extractRequestMetadata(req)
      });

      res.status(201).json({
        success: true,
        message: 'Signup link created successfully',
        data: {
          signupLink: {
            id: result.signupLink._id,
            email: result.signupLink.userData.email,
            firstName: result.signupLink.userData.firstName,
            lastName: result.signupLink.userData.lastName,
            role: result.signupLink.userData.role,
            expiresAt: result.signupLink.expiresAt,
            isUsed: result.signupLink.isUsed,
            createdAt: result.signupLink.createdAt
          },
          url: result.url,
          token: result.token
        }
      });
    } catch (error: any) {
      logger.error('Create signup link error:', error);
      
      // Handle specific error cases
      if (error.message.includes('already exists')) {
        return res.status(409).json({
          success: false,
          error: error.message
        });
      }

      if (error.message.includes('Only administrators')) {
        return res.status(403).json({
          success: false,
          error: 'Insufficient permissions to create signup links'
        });
      }

      res.status(500).json({
        success: false,
        error: 'Failed to create signup link'
      });
    }
  }

  /**
   * Get all signup links created by the admin
   */
  static async getSignupLinks(req: AuthenticatedRequest, res: Response) {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 20;
      const includeUsed = req.query.includeUsed !== 'false'; // Default true
      const includeExpired = req.query.includeExpired !== 'false'; // Default true
      const email = req.query.email as string;
      const role = req.query.role as string;

      // Get signup links from service
      const allLinks = await SignupLinkService.getSignupLinks(
        req.user!._id,
        includeUsed,
        includeExpired
      );

      // Apply additional filtering
      let filteredLinks = allLinks;

      if (email) {
        filteredLinks = filteredLinks.filter(link => 
          link.userData.email.toLowerCase().includes(email.toLowerCase())
        );
      }

      if (role) {
        filteredLinks = filteredLinks.filter(link => 
          link.userData.role === role
        );
      }

      // Apply pagination
      const total = filteredLinks.length;
      const skip = (page - 1) * limit;
      const paginatedLinks = filteredLinks.slice(skip, skip + limit);

      // Format response data
      const formattedLinks = paginatedLinks.map(link => ({
        id: link._id,
        email: link.userData.email,
        firstName: link.userData.firstName,
        lastName: link.userData.lastName,
        role: link.userData.role,
        isUsed: link.isUsed,
        usedBy: link.usedBy,
        usedAt: link.usedAt,
        expiresAt: link.expiresAt,
        createdAt: link.createdAt,
        isExpired: link.isExpired(),
        isValid: link.isValid(),
        signupUrl: link.signupUrl // Include the stored signup URL
      }));

      res.json({
        success: true,
        data: {
          signupLinks: formattedLinks,
          pagination: {
            page,
            limit,
            total,
            pages: Math.ceil(total / limit)
          },
          filters: {
            includeUsed,
            includeExpired,
            email: email || null,
            role: role || null
          }
        }
      });
    } catch (error: any) {
      logger.error('Get signup links error:', error);

      if (error.message.includes('Only administrators')) {
        return res.status(403).json({
          success: false,
          error: 'Insufficient permissions to view signup links'
        });
      }

      res.status(500).json({
        success: false,
        error: 'Failed to fetch signup links'
      });
    }
  }

  /**
   * Revoke (invalidate) a signup link
   */
  static async revokeSignupLink(req: AuthenticatedRequest, res: Response) {
    try {
      const { linkId } = req.params;
      
      // Validate request body
      const { error, value } = revokeSignupLinkSchema.validate(req.body);
      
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

      const { reason } = value;

      if (!linkId) {
        return res.status(400).json({
          success: false,
          error: 'Link ID is required'
        });
      }

      // Get the signup link first to capture details for logging
      const signupLink = await SignupLinkService.getSignupLinkById(linkId, req.user!._id);
      
      if (!signupLink) {
        return res.status(404).json({
          success: false,
          error: 'Signup link not found or access denied'
        });
      }

      // Revoke the signup link
      const revokedLink = await SignupLinkService.revokeSignupLink(linkId, req.user!._id);

      // Log the signup link revocation
      await AuditService.logAction({
        adminId: req.user!._id,
        action: 'signup_link_revoked',
        resource: 'signup_link',
        resourceId: linkId,
        details: {
          targetEmail: signupLink.userData.email,
          targetRole: signupLink.userData.role,
          reason: reason || 'No reason provided',
          wasUsed: signupLink.isUsed,
          wasExpired: signupLink.isExpired()
        },
        ...AuditService.extractRequestMetadata(req)
      });

      res.json({
        success: true,
        message: 'Signup link revoked successfully',
        data: {
          signupLink: {
            id: revokedLink._id,
            email: revokedLink.userData.email,
            firstName: revokedLink.userData.firstName,
            lastName: revokedLink.userData.lastName,
            role: revokedLink.userData.role,
            isUsed: revokedLink.isUsed,
            usedBy: revokedLink.usedBy,
            usedAt: revokedLink.usedAt,
            expiresAt: revokedLink.expiresAt,
            createdAt: revokedLink.createdAt
          }
        }
      });
    } catch (error: any) {
      logger.error('Revoke signup link error:', error);

      // Handle specific error cases
      if (error.message.includes('not found')) {
        return res.status(404).json({
          success: false,
          error: 'Signup link not found'
        });
      }

      if (error.message.includes('only revoke your own')) {
        return res.status(403).json({
          success: false,
          error: 'You can only revoke your own signup links'
        });
      }

      if (error.message.includes('already been used')) {
        return res.status(400).json({
          success: false,
          error: 'Cannot revoke a signup link that has already been used'
        });
      }

      res.status(500).json({
        success: false,
        error: 'Failed to revoke signup link'
      });
    }
  }

  /**
   * Get signup link statistics for the admin
   */
  static async getSignupLinkStats(req: AuthenticatedRequest, res: Response) {
    try {
      // Get statistics for the current admin
      const stats = await SignupLinkService.getSignupLinkStats(req.user!._id);

      // Get additional breakdown by role
      const allLinks = await SignupLinkService.getSignupLinks(req.user!._id, true, true);
      
      const roleBreakdown = allLinks.reduce((acc, link) => {
        const role = link.userData.role;
        if (!acc[role]) {
          acc[role] = { total: 0, used: 0, expired: 0, active: 0 };
        }
        
        acc[role].total++;
        
        if (link.isUsed) {
          acc[role].used++;
        } else if (link.isExpired()) {
          acc[role].expired++;
        } else {
          acc[role].active++;
        }
        
        return acc;
      }, {} as Record<string, { total: number; used: number; expired: number; active: number }>);

      res.json({
        success: true,
        data: {
          overall: stats,
          byRole: roleBreakdown
        }
      });
    } catch (error: any) {
      logger.error('Get signup link stats error:', error);

      if (error.message.includes('Only administrators')) {
        return res.status(403).json({
          success: false,
          error: 'Insufficient permissions to view signup link statistics'
        });
      }

      res.status(500).json({
        success: false,
        error: 'Failed to fetch signup link statistics'
      });
    }
  }

  /**
   * Get a specific signup link by ID
   */
  static async getSignupLinkById(req: AuthenticatedRequest, res: Response) {
    try {
      const { linkId } = req.params;

      if (!linkId) {
        return res.status(400).json({
          success: false,
          error: 'Link ID is required'
        });
      }

      const signupLink = await SignupLinkService.getSignupLinkById(linkId, req.user!._id);

      if (!signupLink) {
        return res.status(404).json({
          success: false,
          error: 'Signup link not found or access denied'
        });
      }

      res.json({
        success: true,
        data: {
          signupLink: {
            id: signupLink._id,
            email: signupLink.userData.email,
            firstName: signupLink.userData.firstName,
            lastName: signupLink.userData.lastName,
            role: signupLink.userData.role,
            isUsed: signupLink.isUsed,
            usedBy: signupLink.usedBy,
            usedAt: signupLink.usedAt,
            expiresAt: signupLink.expiresAt,
            createdAt: signupLink.createdAt,
            isExpired: signupLink.isExpired(),
            isValid: signupLink.isValid()
          }
        }
      });
    } catch (error: any) {
      logger.error('Get signup link by ID error:', error);

      if (error.message.includes('access your own')) {
        return res.status(403).json({
          success: false,
          error: 'You can only access your own signup links'
        });
      }

      res.status(500).json({
        success: false,
        error: 'Failed to fetch signup link'
      });
    }
  }
}