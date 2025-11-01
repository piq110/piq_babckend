import { Product, IProduct } from '../../models/Product';
import { LeadAssignment, ILeadAssignment } from '../../models/LeadAssignment';
import { EmailTrackingService } from './emailTrackingService';
import { logger } from '../../utils/logger';

export interface AvailabilityPeriodConfig {
  defaultAvailabilityHours: number;
  maxAvailabilityHours: number;
  allowExtensions: boolean;
  autoReleaseExpired: boolean;
}

export interface UpdateAvailabilityConfigData {
  defaultAvailabilityHours?: number;
  maxAvailabilityHours?: number;
  allowExtensions?: boolean;
  autoReleaseExpired?: boolean;
}

export interface AvailabilityPeriodStats {
  productId: string;
  productName: string;
  config: AvailabilityPeriodConfig;
  activeAssignments: number;
  expiredAssignments: number;
  averageAssignmentDuration: number;
  extensionUsage: {
    totalExtensions: number;
    averageExtensionHours: number;
  };
}

export class AvailabilityPeriodService {
  /**
   * Get availability period configuration for a product
   */
  static async getProductAvailabilityConfig(productId: string): Promise<AvailabilityPeriodConfig> {
    try {
      const product = await Product.findById(productId);
      
      if (!product) {
        throw new Error('Product not found');
      }

      return product.leadAssignmentConfig;
    } catch (error: any) {
      logger.error('Error getting product availability config:', error);
      throw error;
    }
  }

  /**
   * Update availability period configuration for a product
   */
  static async updateProductAvailabilityConfig(
    productId: string,
    configData: UpdateAvailabilityConfigData
  ): Promise<IProduct> {
    try {
      logger.info(`Updating availability config for product ${productId}`, configData);

      const product = await Product.findById(productId);
      
      if (!product) {
        throw new Error('Product not found');
      }

      // Validate configuration
      if (configData.defaultAvailabilityHours !== undefined) {
        if (configData.defaultAvailabilityHours < 1 || configData.defaultAvailabilityHours > 168) {
          throw new Error('Default availability hours must be between 1 and 168');
        }
      }

      if (configData.maxAvailabilityHours !== undefined) {
        if (configData.maxAvailabilityHours < 1 || configData.maxAvailabilityHours > 336) {
          throw new Error('Maximum availability hours must be between 1 and 336');
        }
      }

      // Ensure max is greater than or equal to default
      const newDefault = configData.defaultAvailabilityHours ?? product.leadAssignmentConfig.defaultAvailabilityHours;
      const newMax = configData.maxAvailabilityHours ?? product.leadAssignmentConfig.maxAvailabilityHours;

      if (newMax < newDefault) {
        throw new Error('Maximum availability hours must be greater than or equal to default availability hours');
      }

      // Update configuration
      Object.assign(product.leadAssignmentConfig, configData);
      await product.save();

      logger.info(`Availability config updated for product ${productId}`);
      return product;
    } catch (error: any) {
      logger.error('Error updating product availability config:', error);
      throw error;
    }
  }

  /**
   * Get default availability hours for a product
   */
  static async getDefaultAvailabilityHours(productId: string): Promise<number> {
    try {
      const config = await this.getProductAvailabilityConfig(productId);
      return config.defaultAvailabilityHours;
    } catch (error: any) {
      logger.error('Error getting default availability hours:', error);
      // Return system default if product config fails
      return 24;
    }
  }

  /**
   * Check if extensions are allowed for a product
   */
  static async areExtensionsAllowed(productId: string): Promise<boolean> {
    try {
      const config = await this.getProductAvailabilityConfig(productId);
      return config.allowExtensions;
    } catch (error: any) {
      logger.error('Error checking if extensions are allowed:', error);
      // Return false as safe default
      return false;
    }
  }

  /**
   * Get maximum allowed extension hours for a product
   */
  static async getMaxExtensionHours(productId: string, currentHours: number): Promise<number> {
    try {
      const config = await this.getProductAvailabilityConfig(productId);
      
      if (!config.allowExtensions) {
        return 0;
      }

      return Math.max(0, config.maxAvailabilityHours - currentHours);
    } catch (error: any) {
      logger.error('Error getting max extension hours:', error);
      return 0;
    }
  }

  /**
   * Validate assignment extension request
   */
  static async validateExtensionRequest(
    assignmentId: string,
    requestedHours: number
  ): Promise<{
    isValid: boolean;
    reason?: string;
    maxAllowedHours?: number;
  }> {
    try {
      const assignment = await LeadAssignment.findById(assignmentId);
      
      if (!assignment) {
        return { isValid: false, reason: 'Assignment not found' };
      }

      if (!assignment.isActive) {
        return { isValid: false, reason: 'Assignment is not active' };
      }

      if (assignment.emailSent) {
        return { isValid: false, reason: 'Cannot extend assignment after email has been sent' };
      }

      if (assignment.isExpired()) {
        return { isValid: false, reason: 'Assignment has already expired' };
      }

      const config = await this.getProductAvailabilityConfig(assignment.productId);
      
      if (!config.allowExtensions) {
        return { isValid: false, reason: 'Extensions are not allowed for this product' };
      }

      // Calculate current assignment duration
      const assignedTime = new Date(assignment.assignedAt).getTime();
      const expiryTime = new Date(assignment.expiresAt).getTime();
      const currentDurationHours = (expiryTime - assignedTime) / (1000 * 60 * 60);

      // Check if extension would exceed maximum
      const newDurationHours = currentDurationHours + requestedHours;
      
      if (newDurationHours > config.maxAvailabilityHours) {
        const maxAllowedExtension = config.maxAvailabilityHours - currentDurationHours;
        return {
          isValid: false,
          reason: `Extension would exceed maximum availability period of ${config.maxAvailabilityHours} hours`,
          maxAllowedHours: Math.max(0, maxAllowedExtension)
        };
      }

      return { isValid: true };
    } catch (error: any) {
      logger.error('Error validating extension request:', error);
      return { isValid: false, reason: 'Validation failed due to system error' };
    }
  }

  /**
   * Process automatic release of expired assignments for products with auto-release enabled
   */
  static async processAutoReleaseForProducts(): Promise<{
    processedProducts: number;
    totalReleased: number;
    productResults: Array<{
      productId: string;
      productName: string;
      releasedCount: number;
      errors: string[];
    }>;
  }> {
    try {
      logger.info('Starting auto-release processing for products');

      // Get products with auto-release enabled
      const products = await Product.find({
        'leadAssignmentConfig.autoReleaseExpired': true,
        status: 'active'
      });

      const productResults = [];
      let totalReleased = 0;

      for (const product of products) {
        try {
          // Get expired assignments for this product
          const expiredAssignments = await LeadAssignment.find({
            productId: product._id,
            isActive: true,
            expiresAt: { $lt: new Date() },
            emailSent: false
          });

          let releasedCount = 0;
          const errors: string[] = [];

          for (const assignment of expiredAssignments) {
            try {
              await assignment.releaseAssignment('expired');
              releasedCount++;
            } catch (error: any) {
              errors.push(`Failed to release assignment ${assignment._id}: ${error.message}`);
            }
          }

          productResults.push({
            productId: product._id,
            productName: product.name,
            releasedCount,
            errors
          });

          totalReleased += releasedCount;

          logger.info(`Auto-release completed for product ${product.name}: ${releasedCount} assignments released`);
        } catch (error: any) {
          productResults.push({
            productId: product._id,
            productName: product.name,
            releasedCount: 0,
            errors: [`Product processing failed: ${error.message}`]
          });
        }
      }

      logger.info(`Auto-release processing completed: ${totalReleased} assignments released across ${products.length} products`);

      return {
        processedProducts: products.length,
        totalReleased,
        productResults
      };
    } catch (error: any) {
      logger.error('Error in auto-release processing:', error);
      throw error;
    }
  }

  /**
   * Get availability period statistics for a product
   */
  static async getAvailabilityStats(productId: string): Promise<AvailabilityPeriodStats> {
    try {
      const [product, activeAssignments, expiredAssignments, allAssignments] = await Promise.all([
        Product.findById(productId),
        LeadAssignment.countDocuments({ productId, isActive: true }),
        LeadAssignment.countDocuments({ 
          productId, 
          isActive: false, 
          releaseReason: 'expired' 
        }),
        LeadAssignment.find({ productId }).select('assignedAt expiresAt releasedAt')
      ]);

      if (!product) {
        throw new Error('Product not found');
      }

      // Calculate average assignment duration
      const completedAssignments = allAssignments.filter(a => a.releasedAt);
      let averageAssignmentDuration = 0;

      if (completedAssignments.length > 0) {
        const totalDuration = completedAssignments.reduce((sum, assignment) => {
          const start = new Date(assignment.assignedAt).getTime();
          const end = new Date(assignment.releasedAt!).getTime();
          return sum + (end - start);
        }, 0);

        averageAssignmentDuration = totalDuration / completedAssignments.length / (1000 * 60 * 60); // Convert to hours
      }

      // Calculate extension usage (this would require tracking extensions in the assignment model)
      // For now, we'll estimate based on assignments that lasted longer than default
      const defaultHours = product.leadAssignmentConfig.defaultAvailabilityHours;
      const extendedAssignments = allAssignments.filter(assignment => {
        const start = new Date(assignment.assignedAt).getTime();
        const end = new Date(assignment.expiresAt).getTime();
        const duration = (end - start) / (1000 * 60 * 60);
        return duration > defaultHours;
      });

      const extensionUsage = {
        totalExtensions: extendedAssignments.length,
        averageExtensionHours: extendedAssignments.length > 0 
          ? extendedAssignments.reduce((sum, assignment) => {
              const start = new Date(assignment.assignedAt).getTime();
              const end = new Date(assignment.expiresAt).getTime();
              const duration = (end - start) / (1000 * 60 * 60);
              return sum + Math.max(0, duration - defaultHours);
            }, 0) / extendedAssignments.length
          : 0
      };

      return {
        productId: product._id,
        productName: product.name,
        config: product.leadAssignmentConfig,
        activeAssignments,
        expiredAssignments,
        averageAssignmentDuration: Math.round(averageAssignmentDuration * 100) / 100,
        extensionUsage: {
          totalExtensions: extensionUsage.totalExtensions,
          averageExtensionHours: Math.round(extensionUsage.averageExtensionHours * 100) / 100
        }
      };
    } catch (error: any) {
      logger.error('Error getting availability stats:', error);
      throw error;
    }
  }

  /**
   * Get availability period statistics for all products
   */
  static async getAllProductsAvailabilityStats(): Promise<AvailabilityPeriodStats[]> {
    try {
      const products = await Product.find({ status: 'active' });
      
      const statsPromises = products.map(product => 
        this.getAvailabilityStats(product._id)
      );

      const stats = await Promise.all(statsPromises);
      return stats;
    } catch (error: any) {
      logger.error('Error getting all products availability stats:', error);
      throw error;
    }
  }

  /**
   * Optimize availability periods based on historical data
   */
  static async suggestOptimalAvailabilityPeriods(productId: string): Promise<{
    currentConfig: AvailabilityPeriodConfig;
    suggestions: {
      recommendedDefaultHours: number;
      recommendedMaxHours: number;
      reasoning: string[];
    };
    stats: {
      conversionRate: number;
      averageTimeToEmail: number;
      expirationRate: number;
    };
  }> {
    try {
      const [product, assignments] = await Promise.all([
        Product.findById(productId),
        LeadAssignment.find({ productId }).populate('leadId')
      ]);

      if (!product) {
        throw new Error('Product not found');
      }

      // Calculate key metrics
      const totalAssignments = assignments.length;
      const emailsSent = assignments.filter(a => a.emailSent).length;
      const expired = assignments.filter(a => a.releaseReason === 'expired').length;
      
      const conversionRate = totalAssignments > 0 ? (emailsSent / totalAssignments) * 100 : 0;
      const expirationRate = totalAssignments > 0 ? (expired / totalAssignments) * 100 : 0;

      // Calculate average time to email for successful assignments
      const successfulAssignments = assignments.filter(a => a.emailSent && a.emailSentAt);
      let averageTimeToEmail = 0;

      if (successfulAssignments.length > 0) {
        const totalTime = successfulAssignments.reduce((sum, assignment) => {
          const start = new Date(assignment.assignedAt).getTime();
          const end = new Date(assignment.emailSentAt!).getTime();
          return sum + (end - start);
        }, 0);

        averageTimeToEmail = totalTime / successfulAssignments.length / (1000 * 60 * 60); // Convert to hours
      }

      // Generate suggestions based on data
      const reasoning: string[] = [];
      let recommendedDefaultHours = product.leadAssignmentConfig.defaultAvailabilityHours;
      let recommendedMaxHours = product.leadAssignmentConfig.maxAvailabilityHours;

      if (expirationRate > 30) {
        recommendedDefaultHours = Math.min(168, Math.ceil(averageTimeToEmail * 1.5));
        reasoning.push(`High expiration rate (${expirationRate.toFixed(1)}%) suggests increasing default availability period`);
      } else if (expirationRate < 10 && averageTimeToEmail < recommendedDefaultHours * 0.5) {
        recommendedDefaultHours = Math.max(6, Math.ceil(averageTimeToEmail * 1.2));
        reasoning.push(`Low expiration rate and quick email turnaround suggests shorter availability period could be sufficient`);
      }

      if (conversionRate < 50) {
        recommendedMaxHours = Math.min(336, recommendedDefaultHours * 2);
        reasoning.push(`Low conversion rate suggests allowing longer maximum periods for extensions`);
      }

      if (reasoning.length === 0) {
        reasoning.push('Current configuration appears optimal based on historical performance');
      }

      return {
        currentConfig: product.leadAssignmentConfig,
        suggestions: {
          recommendedDefaultHours,
          recommendedMaxHours,
          reasoning
        },
        stats: {
          conversionRate: Math.round(conversionRate * 100) / 100,
          averageTimeToEmail: Math.round(averageTimeToEmail * 100) / 100,
          expirationRate: Math.round(expirationRate * 100) / 100
        }
      };
    } catch (error: any) {
      logger.error('Error generating availability period suggestions:', error);
      throw error;
    }
  }
}