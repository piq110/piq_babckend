import { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { User, IUser } from '../models/User';
import { logger } from '../utils/logger';
import { AuthenticatedRequest } from './auth';

export interface SuperAdminAuthenticatedRequest extends AuthenticatedRequest {
  isSuperAdmin?: boolean;
  superAdminBypass?: boolean;
}

/**
 * Middleware to authenticate super admin using environment-based credentials
 * This bypasses normal authentication flow for super admin access
 */
export const authenticateSuperAdmin = async (req: SuperAdminAuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const { email, password } = req.body;

    // Check if super admin credentials are configured
    const superAdminEmail = process.env.SUPER_ADMIN_EMAIL;
    const superAdminPassword = process.env.SUPER_ADMIN_PASSWORD;

    if (!superAdminEmail || !superAdminPassword) {
      logger.error('Super admin credentials not configured in environment variables');
      return res.status(500).json({
        success: false,
        error: 'Super admin authentication not configured'
      });
    }

    // Check if the provided email matches super admin email
    if (email !== superAdminEmail) {
      return res.status(401).json({
        success: false,
        error: 'Invalid super admin credentials'
      });
    }

    // Validate password against environment variable
    // Note: In production, SUPER_ADMIN_PASSWORD should be pre-hashed
    let isValidPassword = false;
    
    try {
      // Try to compare as hashed password first
      isValidPassword = await bcrypt.compare(password, superAdminPassword);
    } catch (error) {
      // If comparison fails, the env password might be plain text (development only)
      if (process.env.NODE_ENV === 'development') {
        isValidPassword = password === superAdminPassword;
        logger.warn('Super admin password is stored as plain text. This should be hashed in production.');
      }
    }

    if (!isValidPassword) {
      logger.warn(`Failed super admin login attempt from IP: ${req.ip}`);
      return res.status(401).json({
        success: false,
        error: 'Invalid super admin credentials'
      });
    }

    // Create or retrieve super admin user
    let superAdmin = await User.findOne({ email: superAdminEmail });

    if (!superAdmin) {
      // Create super admin user if it doesn't exist
      superAdmin = new User({
        email: superAdminEmail,
        password: superAdminPassword, // Will be hashed by pre-save middleware
        firstName: 'Super',
        lastName: 'Admin',
        role: 'admin',
        status: 'active',
        emailVerified: true,
        mfaEnabled: false, // Super admin bypasses MFA
        kycRequired: false,
        kycCompleted: true,
        createdInAlphaStage: false
      });

      await superAdmin.save();
      logger.info('Super admin user created');
    } else {
      // Update last login
      superAdmin.lastLogin = new Date();
      await superAdmin.save();
    }

    // Set user in request with super admin flags
    req.user = superAdmin;
    req.userId = superAdmin._id;
    req.isSuperAdmin = true;
    req.superAdminBypass = true;

    logger.info(`Super admin authenticated successfully from IP: ${req.ip}`);
    next();
  } catch (error) {
    logger.error('Super admin authentication error:', error);
    return res.status(500).json({
      success: false,
      error: 'Super admin authentication failed'
    });
  }
};

/**
 * Middleware to check if current user is super admin and grant bypass privileges
 * This can be used in combination with regular authentication
 */
export const checkSuperAdminStatus = async (req: SuperAdminAuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    // If user is already authenticated, check if they're super admin
    if (req.user && req.user.isSuperAdmin()) {
      req.isSuperAdmin = true;
      req.superAdminBypass = true;
      logger.debug(`Super admin status confirmed for user: ${req.user.email}`);
    }

    next();
  } catch (error) {
    logger.error('Super admin status check error:', error);
    next(); // Continue without super admin privileges
  }
};

/**
 * Middleware that allows super admin to bypass authentication requirements
 * Should be used before regular authentication middleware
 */
export const superAdminBypass = async (req: SuperAdminAuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    const superAdminHeader = req.headers['x-super-admin-auth'];

    // Check if super admin bypass is requested
    if (superAdminHeader === 'true' && authHeader) {
      const credentials = Buffer.from(authHeader.replace('Basic ', ''), 'base64').toString().split(':');
      const [email, password] = credentials;

      const superAdminEmail = process.env.SUPER_ADMIN_EMAIL;
      const superAdminPassword = process.env.SUPER_ADMIN_PASSWORD;

      if (email === superAdminEmail && superAdminPassword) {
        let isValidPassword = false;
        
        try {
          isValidPassword = await bcrypt.compare(password, superAdminPassword);
        } catch (error) {
          if (process.env.NODE_ENV === 'development') {
            isValidPassword = password === superAdminPassword;
          }
        }

        if (isValidPassword) {
          // Create or get super admin user
          let superAdmin = await User.findOne({ email: superAdminEmail });
          
          if (!superAdmin) {
            superAdmin = new User({
              email: superAdminEmail,
              password: superAdminPassword,
              firstName: 'Super',
              lastName: 'Admin',
              role: 'admin',
              status: 'active',
              emailVerified: true,
              mfaEnabled: false,
              kycRequired: false,
              kycCompleted: true,
              createdInAlphaStage: false
            });
            await superAdmin.save();
          }

          req.user = superAdmin;
          req.userId = superAdmin._id;
          req.isSuperAdmin = true;
          req.superAdminBypass = true;

          logger.info(`Super admin bypass activated for: ${email}`);
          return next();
        }
      }
    }

    // No super admin bypass, continue with normal flow
    next();
  } catch (error) {
    logger.error('Super admin bypass error:', error);
    next(); // Continue with normal authentication
  }
};

/**
 * Middleware to require super admin access for specific operations
 */
export const requireSuperAdmin = (req: SuperAdminAuthenticatedRequest, res: Response, next: NextFunction) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required'
    });
  }

  if (!req.user.isSuperAdmin()) {
    logger.warn(`Non-super admin attempted to access super admin endpoint: ${req.user.email}`);
    return res.status(403).json({
      success: false,
      error: 'Super admin access required'
    });
  }

  next();
};

/**
 * Middleware that grants unrestricted access to super admin
 * Bypasses role checks, status checks, MFA, etc.
 */
export const grantSuperAdminAccess = (req: SuperAdminAuthenticatedRequest, res: Response, next: NextFunction) => {
  if (req.isSuperAdmin && req.superAdminBypass) {
    // Super admin bypasses all restrictions
    logger.debug('Super admin access granted, bypassing all restrictions');
    return next();
  }

  // Not super admin, continue with normal middleware chain
  next();
};

/**
 * Utility function to check if request has super admin privileges
 */
export const hasSuperAdminAccess = (req: SuperAdminAuthenticatedRequest): boolean => {
  return !!(req.isSuperAdmin && req.superAdminBypass);
};

/**
 * Middleware to log super admin actions for audit purposes
 */
export const logSuperAdminAction = async (req: SuperAdminAuthenticatedRequest, res: Response, next: NextFunction) => {
  if (req.isSuperAdmin) {
    const originalSend = res.send;
    
    res.send = function(data) {
      // Log super admin action after response
      if (res.statusCode >= 200 && res.statusCode < 300) {
        logger.info('Super admin action logged', {
          email: req.user?.email,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          ip: req.ip,
          userAgent: req.headers['user-agent'],
          timestamp: new Date().toISOString()
        });
      }
      
      return originalSend.call(this, data);
    };
  }

  next();
};