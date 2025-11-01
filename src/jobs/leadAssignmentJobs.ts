import { EmailTrackingService } from '../services/lead/emailTrackingService';
import { LeadAssignment } from '../models/LeadAssignment';
import { Product } from '../models/Product';
import { logger } from '../utils/logger';

/**
 * Job to manage lead assignment availability periods and automatic cleanup
 */
export class LeadAssignmentJobs {
  /**
   * Release expired lead assignments
   * This job should be run periodically (e.g., every hour) to check for assignments
   * that have passed their expiration time and release them back to the pool
   */
  static async releaseExpiredAssignments(): Promise<{
    releasedCount: number;
    releasedAssignments: string[];
    errors: string[];
  }> {
    try {
      logger.info('Starting expired assignment release job');
      
      const result = await EmailTrackingService.releaseExpiredAssignments();
      
      logger.info(`Expired assignment release job completed: ${result.releasedCount} assignments released`, {
        releasedCount: result.releasedCount,
        releasedAssignments: result.releasedAssignments
      });

      return {
        releasedCount: result.releasedCount,
        releasedAssignments: result.releasedAssignments,
        errors: []
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      logger.error('Expired assignment release job failed', {
        error: errorMessage,
        stack: error instanceof Error ? error.stack : undefined
      });
      
      return {
        releasedCount: 0,
        releasedAssignments: [],
        errors: [errorMessage]
      };
    }
  }

  /**
   * Send notifications for assignments that are about to expire
   * This job can be used to notify marketers about expiring assignments
   */
  static async notifyExpiringAssignments(hoursBeforeExpiry: number = 2): Promise<{
    notificationsSent: number;
    expiringAssignments: any[];
    errors: string[];
  }> {
    try {
      logger.info(`Starting expiring assignment notification job (${hoursBeforeExpiry} hours before expiry)`);
      
      const expiringAssignments = await EmailTrackingService.getExpiringAssignments(hoursBeforeExpiry);
      
      // TODO: Implement notification service integration
      // For now, we'll just log the assignments that need notifications
      const notificationPromises = expiringAssignments.map(async (assignment) => {
        try {
          // This would integrate with your notification service
          logger.info('Assignment expiring soon', {
            assignmentId: assignment._id,
            marketerId: assignment.marketerId,
            leadId: assignment.leadId,
            productId: assignment.productId,
            expiresAt: assignment.expiresAt,
            remainingTime: assignment.getRemainingTime()
          });
          
          // TODO: Send actual notification (email, push, etc.)
          // await NotificationService.sendExpiringAssignmentNotification(assignment);
          
          return { success: true, assignmentId: assignment._id };
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : 'Unknown error';
          logger.error(`Failed to send notification for assignment ${assignment._id}`, { error: errorMessage });
          return { success: false, assignmentId: assignment._id, error: errorMessage };
        }
      });

      const results = await Promise.all(notificationPromises);
      const successful = results.filter(r => r.success);
      const failed = results.filter(r => !r.success);

      logger.info(`Expiring assignment notification job completed: ${successful.length} notifications sent, ${failed.length} failed`, {
        successful: successful.length,
        failed: failed.length,
        totalExpiring: expiringAssignments.length
      });

      return {
        notificationsSent: successful.length,
        expiringAssignments: expiringAssignments.map(a => ({
          assignmentId: a._id,
          marketerId: a.marketerId,
          leadId: a.leadId,
          productId: a.productId,
          expiresAt: a.expiresAt,
          remainingHours: Math.ceil(a.getRemainingTime() / (1000 * 60 * 60))
        })),
        errors: failed.map(f => f.error).filter(Boolean) as string[]
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      logger.error('Expiring assignment notification job failed', {
        error: errorMessage,
        stack: error instanceof Error ? error.stack : undefined
      });
      
      return {
        notificationsSent: 0,
        expiringAssignments: [],
        errors: [errorMessage]
      };
    }
  }

  /**
   * Generate assignment lifecycle report
   * This job can be used to generate periodic reports on assignment status
   */
  static async generateAssignmentReport(): Promise<{
    totalAssignments: number;
    activeAssignments: number;
    expiredAssignments: number;
    completedAssignments: number;
    emailsSent: number;
    byProduct: Array<{
      productId: string;
      productName: string;
      total: number;
      active: number;
      expired: number;
      completed: number;
      emailsSent: number;
    }>;
  }> {
    try {
      logger.info('Generating assignment lifecycle report');

      // Get overall statistics
      const overallStats = await LeadAssignment.getAssignmentStats();
      
      // Get statistics by product
      const products = await Product.find({ status: 'active' }).select('_id name');
      
      const productStatsPromises = products.map(async (product) => {
        const stats = await LeadAssignment.getAssignmentStats(product._id);
        return {
          productId: product._id,
          productName: product.name,
          total: stats.total,
          active: stats.active,
          expired: stats.expired,
          completed: stats.completed,
          emailsSent: stats.emailSent
        };
      });

      const byProduct = await Promise.all(productStatsPromises);

      const report = {
        totalAssignments: overallStats.total,
        activeAssignments: overallStats.active,
        expiredAssignments: overallStats.expired,
        completedAssignments: overallStats.completed,
        emailsSent: overallStats.emailSent,
        byProduct
      };

      logger.info('Assignment lifecycle report generated', {
        totalAssignments: report.totalAssignments,
        activeAssignments: report.activeAssignments,
        productCount: byProduct.length
      });
      
      return report;
    } catch (error) {
      logger.error('Failed to generate assignment lifecycle report', {
        error: error instanceof Error ? error.message : 'Unknown error'
      });
      throw error;
    }
  }

  /**
   * Clean up old completed assignments
   * This job removes old assignment records to keep the database clean
   */
  static async cleanupOldAssignments(daysOld: number = 90): Promise<{
    deletedCount: number;
    errors: string[];
  }> {
    try {
      logger.info(`Starting cleanup of assignments older than ${daysOld} days`);

      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - daysOld);

      // Only delete completed assignments that are older than the cutoff
      const result = await LeadAssignment.deleteMany({
        isActive: false,
        releaseReason: { $in: ['completed', 'expired'] },
        releasedAt: { $lt: cutoffDate }
      });

      logger.info(`Assignment cleanup completed: ${result.deletedCount} old assignments deleted`, {
        deletedCount: result.deletedCount,
        cutoffDate: cutoffDate.toISOString()
      });

      return {
        deletedCount: result.deletedCount,
        errors: []
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      logger.error('Assignment cleanup job failed', {
        error: errorMessage,
        stack: error instanceof Error ? error.stack : undefined
      });
      
      return {
        deletedCount: 0,
        errors: [errorMessage]
      };
    }
  }

  /**
   * Monitor assignment performance metrics
   * This job tracks conversion rates and assignment effectiveness
   */
  static async monitorAssignmentPerformance(): Promise<{
    totalAssignments: number;
    conversionRate: number;
    averageTimeToEmail: number;
    topPerformingMarketers: Array<{
      marketerId: string;
      marketerName: string;
      assignmentCount: number;
      emailsSent: number;
      conversionRate: number;
    }>;
    productPerformance: Array<{
      productId: string;
      productName: string;
      assignmentCount: number;
      emailsSent: number;
      conversionRate: number;
    }>;
  }> {
    try {
      logger.info('Starting assignment performance monitoring');

      // Get overall performance metrics
      const [totalAssignments, emailsSent] = await Promise.all([
        LeadAssignment.countDocuments(),
        LeadAssignment.countDocuments({ emailSent: true })
      ]);

      const conversionRate = totalAssignments > 0 ? (emailsSent / totalAssignments) * 100 : 0;

      // Calculate average time to email for completed assignments
      const completedAssignments = await LeadAssignment.find({
        emailSent: true,
        emailSentAt: { $exists: true }
      }).select('assignedAt emailSentAt');

      const timeToEmailValues = completedAssignments.map(assignment => {
        const assignedTime = new Date(assignment.assignedAt).getTime();
        const emailTime = new Date(assignment.emailSentAt!).getTime();
        return emailTime - assignedTime;
      });

      const averageTimeToEmail = timeToEmailValues.length > 0 
        ? timeToEmailValues.reduce((sum, time) => sum + time, 0) / timeToEmailValues.length
        : 0;

      // Get top performing marketers
      const marketerPerformance = await LeadAssignment.aggregate([
        {
          $group: {
            _id: '$marketerId',
            assignmentCount: { $sum: 1 },
            emailsSent: { $sum: { $cond: ['$emailSent', 1, 0] } }
          }
        },
        {
          $lookup: {
            from: 'users',
            localField: '_id',
            foreignField: '_id',
            as: 'marketer'
          }
        },
        { $unwind: '$marketer' },
        {
          $project: {
            marketerId: '$_id',
            marketerName: { $concat: ['$marketer.firstName', ' ', '$marketer.lastName'] },
            assignmentCount: 1,
            emailsSent: 1,
            conversionRate: {
              $multiply: [
                { $divide: ['$emailsSent', '$assignmentCount'] },
                100
              ]
            }
          }
        },
        { $sort: { conversionRate: -1 } },
        { $limit: 10 }
      ]);

      // Get product performance
      const productPerformance = await LeadAssignment.aggregate([
        {
          $group: {
            _id: '$productId',
            assignmentCount: { $sum: 1 },
            emailsSent: { $sum: { $cond: ['$emailSent', 1, 0] } }
          }
        },
        {
          $lookup: {
            from: 'products',
            localField: '_id',
            foreignField: '_id',
            as: 'product'
          }
        },
        { $unwind: '$product' },
        {
          $project: {
            productId: '$_id',
            productName: '$product.name',
            assignmentCount: 1,
            emailsSent: 1,
            conversionRate: {
              $multiply: [
                { $divide: ['$emailsSent', '$assignmentCount'] },
                100
              ]
            }
          }
        },
        { $sort: { conversionRate: -1 } }
      ]);

      const report = {
        totalAssignments,
        conversionRate: Math.round(conversionRate * 100) / 100,
        averageTimeToEmail: Math.round(averageTimeToEmail / (1000 * 60 * 60) * 100) / 100, // Convert to hours
        topPerformingMarketers: marketerPerformance,
        productPerformance
      };

      logger.info('Assignment performance monitoring completed', {
        totalAssignments: report.totalAssignments,
        conversionRate: report.conversionRate,
        averageTimeToEmailHours: report.averageTimeToEmail,
        topMarketersCount: marketerPerformance.length,
        productsAnalyzed: productPerformance.length
      });

      return report;
    } catch (error) {
      logger.error('Assignment performance monitoring failed', {
        error: error instanceof Error ? error.message : 'Unknown error'
      });
      throw error;
    }
  }

  /**
   * Run comprehensive automated lead assignment processing
   * This is the main job that should be scheduled to run regularly (e.g., hourly)
   */
  static async runAutomatedProcessing(): Promise<{
    expiredAssignmentsReleased: number;
    notificationsSent: number;
    errors: string[];
  }> {
    try {
      logger.info('Starting automated lead assignment processing job');
      
      // Release expired assignments
      const releaseResult = await this.releaseExpiredAssignments();
      
      // Send notifications for expiring assignments
      const notificationResult = await this.notifyExpiringAssignments(2);
      
      const allErrors = [...releaseResult.errors, ...notificationResult.errors];
      
      logger.info('Automated lead assignment processing completed', {
        expiredAssignmentsReleased: releaseResult.releasedCount,
        notificationsSent: notificationResult.notificationsSent,
        errorCount: allErrors.length
      });

      if (allErrors.length > 0) {
        logger.warn('Errors occurred during automated lead assignment processing', {
          errors: allErrors
        });
      }

      return {
        expiredAssignmentsReleased: releaseResult.releasedCount,
        notificationsSent: notificationResult.notificationsSent,
        errors: allErrors
      };
    } catch (error) {
      logger.error('Automated lead assignment processing job failed', {
        error: error instanceof Error ? error.message : 'Unknown error',
        stack: error instanceof Error ? error.stack : undefined
      });
      throw error;
    }
  }
}