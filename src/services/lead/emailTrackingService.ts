import { LeadAssignment, ILeadAssignment } from '../../models/LeadAssignment';
import { EmailCommunication, IEmailCommunication } from '../../models/EmailCommunication';
import { LeadContact, ILeadContact } from '../../models/LeadContact';
import { logger } from '../../utils/logger';

export interface EmailAssignmentData {
  leadId: string;
  marketerId: string;
  productId: string;
  availabilityHours?: number;
}

export interface EmailSentData {
  assignmentId: string;
  marketerId: string;
  emailSubject?: string;
  campaignId?: string;
  metadata?: Record<string, any>;
}

export interface AssignmentExpirationResult {
  releasedCount: number;
  releasedAssignments: string[];
}

export interface CommunicationCheckResult {
  canContact: boolean;
  reason?: string;
  lastContact?: Date;
  assignmentId?: string;
}

export class EmailTrackingService {
  /**
   * Track email assignment for a lead
   * Creates a new assignment with expiration tracking
   */
  static async trackEmailAssignment(data: EmailAssignmentData): Promise<ILeadAssignment> {
    try {
      const { leadId, marketerId, productId, availabilityHours = 24 } = data;
      
      logger.info(`Tracking email assignment: lead ${leadId}, marketer ${marketerId}, product ${productId}`);

      // Check if lead exists and is active
      const lead = await LeadContact.findById(leadId);
      if (!lead) {
        throw new Error('Lead not found');
      }
      
      if (!lead.isActive) {
        throw new Error('Lead is not active');
      }

      // Check if lead belongs to the specified product
      if (lead.productId !== productId) {
        throw new Error('Lead does not belong to the specified product');
      }

      // Check if lead has already been contacted for this product
      const canContact = await this.canContactLead(leadId, productId);
      if (!canContact.canContact) {
        throw new Error(canContact.reason || 'Lead cannot be contacted');
      }

      // Check if there's already an active assignment for this lead and product
      const existingAssignment = await LeadAssignment.findOne({
        leadId,
        productId,
        isActive: true
      });

      if (existingAssignment) {
        // If assignment belongs to the same marketer, return it
        if (existingAssignment.marketerId === marketerId) {
          logger.info(`Returning existing assignment for marketer ${marketerId}`);
          return existingAssignment;
        }
        throw new Error('Lead is already assigned to another marketer for this product');
      }

      // Create new assignment
      const assignment = await LeadAssignment.createAssignment(
        leadId,
        marketerId,
        productId,
        availabilityHours
      );

      logger.info(`Email assignment created: ${assignment._id}`);
      return assignment;
    } catch (error: any) {
      logger.error('Error tracking email assignment:', error);
      throw error;
    }
  }

  /**
   * Mark email as sent and record communication
   * Prevents duplicate communications and manages assignment lifecycle
   */
  static async markEmailSent(data: EmailSentData): Promise<{
    assignment: ILeadAssignment;
    communication: IEmailCommunication;
  }> {
    try {
      const { assignmentId, marketerId, emailSubject, campaignId, metadata } = data;
      
      logger.info(`Marking email as sent for assignment ${assignmentId} by marketer ${marketerId}`);

      // Get the assignment
      const assignment = await LeadAssignment.findById(assignmentId)
        .populate('leadId')
        .populate('productId');

      if (!assignment) {
        throw new Error('Assignment not found');
      }

      // Verify the assignment belongs to the marketer
      if (assignment.marketerId !== marketerId) {
        throw new Error('Assignment does not belong to the specified marketer');
      }

      // Check if assignment is still active
      if (!assignment.isActive) {
        throw new Error('Assignment is no longer active');
      }

      // Check if email was already marked as sent
      if (assignment.emailSent) {
        throw new Error('Email has already been marked as sent for this assignment');
      }

      // Check if assignment has expired
      if (assignment.isExpired()) {
        // Release the expired assignment
        await assignment.releaseAssignment('expired');
        throw new Error('Assignment has expired and cannot be used');
      }

      // Mark email as sent in the assignment
      await assignment.markEmailSent();

      // Record the communication
      const communication = await EmailCommunication.recordCommunication(
        assignment.leadId,
        marketerId,
        assignment.productId,
        assignmentId,
        emailSubject,
        campaignId,
        metadata
      );

      // Complete the assignment
      await assignment.releaseAssignment('completed');

      logger.info(`Email marked as sent and communication recorded: ${communication._id}`);

      return {
        assignment,
        communication
      };
    } catch (error: any) {
      logger.error('Error marking email as sent:', error);
      throw error;
    }
  }

  /**
   * Check if a lead can be contacted for a specific product
   * Prevents duplicate communications per product
   */
  static async canContactLead(leadId: string, productId: string): Promise<CommunicationCheckResult> {
    try {
      // Check if lead has already been contacted for this product
      const existingCommunication = await EmailCommunication.findOne({
        leadId,
        productId
      }).sort({ sentAt: -1 });

      if (existingCommunication) {
        return {
          canContact: false,
          reason: 'Lead has already been contacted for this product',
          lastContact: existingCommunication.sentAt
        };
      }

      // Check if there's an active assignment for this lead and product
      const activeAssignment = await LeadAssignment.findOne({
        leadId,
        productId,
        isActive: true
      });

      if (activeAssignment) {
        return {
          canContact: false,
          reason: 'Lead is currently assigned to another marketer for this product',
          assignmentId: activeAssignment._id
        };
      }

      return { canContact: true };
    } catch (error: any) {
      logger.error('Error checking if lead can be contacted:', error);
      throw error;
    }
  }

  /**
   * Check if email was sent for a specific product
   * Used to prevent duplicate communications
   */
  static async isEmailSentForProduct(leadId: string, productId: string): Promise<boolean> {
    try {
      const communication = await EmailCommunication.findOne({
        leadId,
        productId
      });

      return !!communication;
    } catch (error: any) {
      logger.error('Error checking if email was sent for product:', error);
      throw error;
    }
  }

  /**
   * Release expired assignments
   * Implements assignment expiration and availability management
   */
  static async releaseExpiredAssignments(): Promise<AssignmentExpirationResult> {
    try {
      logger.info('Releasing expired assignments');

      const result = await LeadAssignment.releaseExpiredAssignments();

      logger.info(`Released ${result.releasedCount} expired assignments`);
      return result;
    } catch (error: any) {
      logger.error('Error releasing expired assignments:', error);
      throw error;
    }
  }

  /**
   * Get assignment history for a lead
   */
  static async getLeadAssignmentHistory(leadId: string): Promise<ILeadAssignment[]> {
    try {
      const history = await LeadAssignment.getLeadAssignmentHistory(leadId);
      return history;
    } catch (error: any) {
      logger.error('Error getting lead assignment history:', error);
      throw error;
    }
  }

  /**
   * Get communication history for a lead
   */
  static async getLeadCommunicationHistory(leadId: string): Promise<IEmailCommunication[]> {
    try {
      const history = await EmailCommunication.getLeadCommunicationHistory(leadId);
      return history;
    } catch (error: any) {
      logger.error('Error getting lead communication history:', error);
      throw error;
    }
  }

  /**
   * Get active assignments for a marketer
   */
  static async getMarketerActiveAssignments(
    marketerId: string,
    productId?: string
  ): Promise<ILeadAssignment[]> {
    try {
      const assignments = await LeadAssignment.getMarketerAssignments(
        marketerId,
        true, // isActive
        productId
      );

      return assignments;
    } catch (error: any) {
      logger.error('Error getting marketer active assignments:', error);
      throw error;
    }
  }

  /**
   * Get marketer's communication history
   */
  static async getMarketerCommunications(
    marketerId: string,
    productId?: string,
    limit?: number,
    skip?: number
  ): Promise<IEmailCommunication[]> {
    try {
      const communications = await EmailCommunication.getMarketerCommunications(
        marketerId,
        productId,
        limit,
        skip
      );

      return communications;
    } catch (error: any) {
      logger.error('Error getting marketer communications:', error);
      throw error;
    }
  }

  /**
   * Extend assignment expiration time
   */
  static async extendAssignmentExpiration(
    assignmentId: string,
    marketerId: string,
    additionalHours: number
  ): Promise<ILeadAssignment> {
    try {
      logger.info(`Extending assignment ${assignmentId} by ${additionalHours} hours`);

      const assignment = await LeadAssignment.findById(assignmentId);
      
      if (!assignment) {
        throw new Error('Assignment not found');
      }

      // Verify the assignment belongs to the marketer
      if (assignment.marketerId !== marketerId) {
        throw new Error('Assignment does not belong to the specified marketer');
      }

      // Check if assignment is still active
      if (!assignment.isActive) {
        throw new Error('Assignment is no longer active');
      }

      // Check if email was already sent
      if (assignment.emailSent) {
        throw new Error('Cannot extend assignment after email has been sent');
      }

      await assignment.extendExpiration(additionalHours);

      logger.info(`Assignment ${assignmentId} extended by ${additionalHours} hours`);
      return assignment;
    } catch (error: any) {
      logger.error('Error extending assignment expiration:', error);
      throw error;
    }
  }

  /**
   * Get assignment statistics for a product or marketer
   */
  static async getAssignmentStats(productId?: string, marketerId?: string): Promise<{
    total: number;
    active: number;
    emailSent: number;
    expired: number;
    completed: number;
  }> {
    try {
      const stats = await LeadAssignment.getAssignmentStats(productId, marketerId);
      return stats;
    } catch (error: any) {
      logger.error('Error getting assignment stats:', error);
      throw error;
    }
  }

  /**
   * Get communication statistics
   */
  static async getCommunicationStats(
    productId?: string,
    marketerId?: string,
    dateFrom?: Date,
    dateTo?: Date
  ): Promise<{
    totalCommunications: number;
    uniqueLeadsCount: number;
    uniqueMarketersCount: number;
    uniqueProductsCount: number;
  }> {
    try {
      const stats = await EmailCommunication.getCommunicationStats(
        productId,
        marketerId,
        dateFrom,
        dateTo
      );
      return stats;
    } catch (error: any) {
      logger.error('Error getting communication stats:', error);
      throw error;
    }
  }

  /**
   * Get leads that have been emailed for a product
   */
  static async getEmailedLeadsForProduct(productId: string): Promise<string[]> {
    try {
      const emailedLeadIds = await EmailCommunication.getEmailedLeadsForProduct(productId);
      return emailedLeadIds;
    } catch (error: any) {
      logger.error('Error getting emailed leads for product:', error);
      throw error;
    }
  }

  /**
   * Bulk release assignments (for admin use)
   */
  static async bulkReleaseAssignments(
    assignmentIds: string[],
    reason: 'expired' | 'completed' | 'manual' = 'manual'
  ): Promise<{ releasedCount: number; errors: string[] }> {
    try {
      logger.info(`Bulk releasing ${assignmentIds.length} assignments with reason: ${reason}`);

      const errors: string[] = [];
      let releasedCount = 0;

      for (const assignmentId of assignmentIds) {
        try {
          const assignment = await LeadAssignment.findById(assignmentId);
          
          if (!assignment) {
            errors.push(`Assignment ${assignmentId} not found`);
            continue;
          }

          if (!assignment.isActive) {
            errors.push(`Assignment ${assignmentId} is already inactive`);
            continue;
          }

          await assignment.releaseAssignment(reason);
          releasedCount++;
        } catch (error: any) {
          errors.push(`Error releasing assignment ${assignmentId}: ${error.message}`);
        }
      }

      logger.info(`Bulk release completed: ${releasedCount} released, ${errors.length} errors`);

      return { releasedCount, errors };
    } catch (error: any) {
      logger.error('Error in bulk release assignments:', error);
      throw error;
    }
  }

  /**
   * Get assignments that are about to expire (for notifications)
   */
  static async getExpiringAssignments(hoursBeforeExpiry: number = 2): Promise<ILeadAssignment[]> {
    try {
      const expiryThreshold = new Date(Date.now() + hoursBeforeExpiry * 60 * 60 * 1000);
      
      const assignments = await LeadAssignment.find({
        isActive: true,
        emailSent: false,
        expiresAt: { $lte: expiryThreshold, $gt: new Date() }
      })
      .populate('leadId', 'email firstName lastName')
      .populate('marketerId', 'firstName lastName email')
      .populate('productId', 'name');

      return assignments;
    } catch (error: any) {
      logger.error('Error getting expiring assignments:', error);
      throw error;
    }
  }

  /**
   * Get comprehensive tracking report for admin dashboard
   */
  static async getTrackingReport(
    productId?: string,
    dateFrom?: Date,
    dateTo?: Date
  ): Promise<{
    assignments: {
      total: number;
      active: number;
      emailSent: number;
      expired: number;
      completed: number;
    };
    communications: {
      totalCommunications: number;
      uniqueLeadsCount: number;
      uniqueMarketersCount: number;
      uniqueProductsCount: number;
    };
    timeline: Array<{
      date: Date;
      count: number;
      uniqueLeadsCount: number;
    }>;
    topMarketers: Array<{
      marketerId: string;
      marketerName: string;
      marketerEmail: string;
      totalCommunications: number;
      uniqueLeadsCount: number;
      uniqueProductsCount: number;
      firstCommunication: Date;
      lastCommunication: Date;
    }>;
  }> {
    try {
      const [
        assignmentStats,
        communicationStats,
        timeline,
        topMarketers
      ] = await Promise.all([
        this.getAssignmentStats(productId),
        this.getCommunicationStats(productId, undefined, dateFrom, dateTo),
        EmailCommunication.getCommunicationTimeline(productId, undefined, 30),
        EmailCommunication.getTopMarketers(productId, 10, dateFrom, dateTo)
      ]);

      return {
        assignments: assignmentStats,
        communications: communicationStats,
        timeline,
        topMarketers
      };
    } catch (error: any) {
      logger.error('Error getting tracking report:', error);
      throw error;
    }
  }
}