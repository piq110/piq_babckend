import mongoose from 'mongoose';
import { LeadContact, ILeadContact } from '../../models/LeadContact';
import { LeadAssignment, ILeadAssignment } from '../../models/LeadAssignment';
import { EmailCommunication, IEmailCommunication } from '../../models/EmailCommunication';
import { AvailabilityPeriodService } from './availabilityPeriodService';
import { PaginationOptions, PaginatedResponse } from '../../types';
import { logger } from '../../utils/logger';

export interface LeadContactData {
  email: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  company?: string;
  metadata?: Record<string, any>;
}

export interface UploadLeadsResult {
  inserted: number;
  duplicates: number;
  total: number;
  errors?: any[];
}

export interface LeadAssignmentResult {
  assignedCount: number;
  assignments: ILeadAssignment[];
  availableCount: number;
}

export interface LeadSearchOptions extends Partial<PaginationOptions> {
  productId?: string;
  isActive?: boolean;
  search?: string;
  uploadedBy?: string;
}

export class LeadService {
  /**
   * Upload leads for a specific product
   * Handles CSV parsing and validation for bulk lead uploads
   */
  static async uploadLeads(
    productId: string,
    leads: LeadContactData[],
    uploadedBy: string
  ): Promise<UploadLeadsResult> {
    try {
      logger.info(`Uploading ${leads.length} leads for product ${productId} by admin ${uploadedBy}`);

      // Validate input data
      if (!leads || leads.length === 0) {
        throw new Error('No leads provided for upload');
      }

      // Validate productId format and convert to ObjectId if needed
      let validProductId = productId;
      try {
        // Check if productId is a valid MongoDB ObjectId
        if (!mongoose.Types.ObjectId.isValid(productId)) {
          throw new Error(`Invalid product ID format: ${productId}`);
        }
        // Ensure it's in the correct ObjectId format
        validProductId = new mongoose.Types.ObjectId(productId).toString();
      } catch (error) {
        logger.error(`Invalid product ID: ${productId}`, error);
        throw new Error(`Invalid product ID format: ${productId}`);
      }

      // Validate each lead data
      const validatedLeads = leads.map((lead, index) => {
        if (!lead.email) {
          throw new Error(`Lead at index ${index} is missing email address`);
        }

        // Basic email validation
        const emailRegex = /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/;
        if (!emailRegex.test(lead.email)) {
          throw new Error(`Invalid email format at index ${index}: ${lead.email}`);
        }

        return {
          email: lead.email.toLowerCase().trim(),
          firstName: lead.firstName?.trim(),
          lastName: lead.lastName?.trim(),
          phone: lead.phone?.trim(),
          company: lead.company?.trim(),
          metadata: lead.metadata || {}
        };
      });

      // Use the model's bulk upload method
      const result = await LeadContact.bulkUploadLeads(
        validatedLeads,
        validProductId,
        uploadedBy
      );

      logger.info(`Lead upload completed: ${result.inserted} inserted, ${result.duplicates} duplicates`);
      return result;
    } catch (error: any) {
      logger.error('Error uploading leads:', error);
      throw error;
    }
  }

  /**
   * Get available leads for a product, excluding already contacted leads
   * Implements lead filtering logic to exclude already contacted leads per product
   */
  static async getAvailableLeads(
    productId: string,
    marketerId?: string,
    limit?: number
  ): Promise<ILeadContact[]> {
    try {
      logger.info(`Getting available leads for product ${productId}, marketer ${marketerId}`);

      // Validate and convert productId to ObjectId format
      let validProductId = productId;
      try {
        if (!mongoose.Types.ObjectId.isValid(productId)) {
          throw new Error(`Invalid product ID format: ${productId}`);
        }
        validProductId = new mongoose.Types.ObjectId(productId).toString();
      } catch (error) {
        logger.error(`Invalid product ID: ${productId}`, error);
        throw new Error(`Invalid product ID format: ${productId}`);
      }

      // Get leads that have been emailed for this product
      const emailedLeadIds = await EmailCommunication.getEmailedLeadsForProduct(validProductId);
      
      // Get leads that are currently assigned and active for this product
      const activeAssignments = await LeadAssignment.find({
        productId: validProductId,
        isActive: true
      }).distinct('leadId');

      // Combine both exclusion lists
      const excludeLeadIds = [...new Set([...emailedLeadIds, ...activeAssignments])];

      // Build query to get available leads
      const query: any = {
        productId: validProductId,
        isActive: true
      };

      // Exclude leads that have been contacted or are currently assigned
      if (excludeLeadIds.length > 0) {
        query._id = { $nin: excludeLeadIds };
      }

      let queryBuilder = LeadContact.find(query)
        .sort({ uploadedAt: 1 }) // FIFO - first uploaded, first assigned
        .populate('productId', 'name category');

      if (limit) {
        queryBuilder = queryBuilder.limit(limit);
      }

      const availableLeads = await queryBuilder.exec();

      logger.info(`Found ${availableLeads.length} available leads for product ${validProductId}`);
      return availableLeads;
    } catch (error: any) {
      logger.error('Error getting available leads:', error);
      throw error;
    }
  }

  /**
   * Assign leads to a marketer for a specific product
   * Creates lead assignments with expiration tracking
   */
  static async assignLeadsToMarketer(
    productId: string,
    marketerId: string,
    requestedCount: number,
    availabilityHours?: number
  ): Promise<LeadAssignmentResult> {
    try {
      logger.info(`Assigning ${requestedCount} leads for product ${productId} to marketer ${marketerId}`);

      // Validate and convert productId to ObjectId format
      let validProductId = productId;
      try {
        if (!mongoose.Types.ObjectId.isValid(productId)) {
          throw new Error(`Invalid product ID format: ${productId}`);
        }
        validProductId = new mongoose.Types.ObjectId(productId).toString();
      } catch (error) {
        logger.error(`Invalid product ID: ${productId}`, error);
        throw new Error(`Invalid product ID format: ${productId}`);
      }

      // Get availability hours from product configuration if not provided
      if (!availabilityHours) {
        availabilityHours = await AvailabilityPeriodService.getDefaultAvailabilityHours(validProductId);
      }

      // Get available leads
      const availableLeads = await this.getAvailableLeads(validProductId, marketerId, requestedCount);
      
      if (availableLeads.length === 0) {
        return {
          assignedCount: 0,
          assignments: [],
          availableCount: 0
        };
      }

      // Determine how many leads to actually assign
      const assignCount = Math.min(requestedCount, availableLeads.length);
      const leadsToAssign = availableLeads.slice(0, assignCount);

      // Create assignments
      const leadIds = leadsToAssign.map(lead => lead._id);
      const assignmentResult = await LeadAssignment.bulkAssignLeads(
        leadIds,
        marketerId,
        validProductId,
        availabilityHours
      );

      logger.info(`Successfully assigned ${assignmentResult.assignedCount} leads to marketer ${marketerId}`);

      return {
        assignedCount: assignmentResult.assignedCount,
        assignments: assignmentResult.assignments,
        availableCount: availableLeads.length
      };
    } catch (error: any) {
      logger.error('Error assigning leads to marketer:', error);
      throw error;
    }
  }

  /**
   * Get leads for a specific product with pagination and filtering
   */
  static async getLeadsForProduct(
    productId: string,
    options: LeadSearchOptions = {}
  ): Promise<PaginatedResponse<ILeadContact>> {
    try {
      const {
        page = 1,
        limit = 10,
        sortBy = 'uploadedAt',
        sortOrder = 'desc',
        isActive,
        search,
        uploadedBy
      } = options;

      // Validate and convert productId to ObjectId format
      let validProductId = productId;
      try {
        if (!mongoose.Types.ObjectId.isValid(productId)) {
          throw new Error(`Invalid product ID format: ${productId}`);
        }
        validProductId = new mongoose.Types.ObjectId(productId).toString();
      } catch (error) {
        logger.error(`Invalid product ID: ${productId}`, error);
        throw new Error(`Invalid product ID format: ${productId}`);
      }

      // Build query
      const query: any = { productId: validProductId };
      
      if (isActive !== undefined) {
        query.isActive = isActive;
      }
      
      if (uploadedBy) {
        query.uploadedBy = uploadedBy;
      }
      
      if (search) {
        query.$or = [
          { email: { $regex: search, $options: 'i' } },
          { firstName: { $regex: search, $options: 'i' } },
          { lastName: { $regex: search, $options: 'i' } },
          { company: { $regex: search, $options: 'i' } }
        ];
      }

      // Build sort object
      const sort: any = {};
      sort[sortBy] = sortOrder === 'asc' ? 1 : -1;

      // Execute query with pagination
      const skip = (page - 1) * limit;
      const [leads, total] = await Promise.all([
        LeadContact.find(query)
          .sort(sort)
          .skip(skip)
          .limit(limit)
          .populate('productId', 'name category')
          .populate('uploadedBy', 'firstName lastName email'),
        LeadContact.countDocuments(query)
      ]);

      const pages = Math.ceil(total / limit);

      return {
        success: true,
        data: leads,
        pagination: {
          page,
          limit,
          total,
          pages
        }
      };
    } catch (error: any) {
      logger.error('Error getting leads for product:', error);
      throw error;
    }
  }

  /**
   * Get lead statistics for a product
   */
  static async getLeadStatsForProduct(productId: string): Promise<{
    total: number;
    active: number;
    inactive: number;
    assigned: number;
    emailed: number;
    available: number;
  }> {
    try {
      // Validate and convert productId to ObjectId format
      let validProductId = productId;
      try {
        if (!mongoose.Types.ObjectId.isValid(productId)) {
          throw new Error(`Invalid product ID format: ${productId}`);
        }
        validProductId = new mongoose.Types.ObjectId(productId).toString();
      } catch (error) {
        logger.error(`Invalid product ID: ${productId}`, error);
        throw new Error(`Invalid product ID format: ${productId}`);
      }

      const [
        leadStats,
        assignedCount,
        emailedLeadIds
      ] = await Promise.all([
        LeadContact.getLeadStats(validProductId),
        LeadAssignment.countDocuments({ productId: validProductId, isActive: true }),
        EmailCommunication.getEmailedLeadsForProduct(validProductId)
      ]);

      const available = Math.max(0, leadStats.active - assignedCount - emailedLeadIds.length);

      return {
        total: leadStats.total,
        active: leadStats.active,
        inactive: leadStats.inactive,
        assigned: assignedCount,
        emailed: emailedLeadIds.length,
        available
      };
    } catch (error: any) {
      logger.error('Error getting lead stats for product:', error);
      throw error;
    }
  }

  /**
   * Get marketer's assigned leads
   */
  static async getMarketerAssignments(
    marketerId: string,
    productId?: string,
    isActive: boolean = true
  ): Promise<ILeadAssignment[]> {
    try {
      const assignments = await LeadAssignment.getMarketerAssignments(
        marketerId,
        isActive,
        productId
      );

      return assignments;
    } catch (error: any) {
      logger.error('Error getting marketer assignments:', error);
      throw error;
    }
  }

  /**
   * Parse CSV data into lead contact format
   * Handles CSV parsing and validation for bulk lead uploads
   */
  static parseCsvData(csvData: string): LeadContactData[] {
    try {
      const lines = csvData.trim().split('\n');
      
      if (lines.length < 2) {
        throw new Error('CSV must contain at least a header row and one data row');
      }

      // Parse header row
      const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
      
      // Validate required headers
      if (!headers.includes('email')) {
        throw new Error('CSV must contain an "email" column');
      }

      // Map headers to field names
      const fieldMap: { [key: string]: string } = {
        'email': 'email',
        'first name': 'firstName',
        'firstname': 'firstName',
        'first_name': 'firstName',
        'last name': 'lastName',
        'lastname': 'lastName',
        'last_name': 'lastName',
        'phone': 'phone',
        'phone number': 'phone',
        'company': 'company',
        'company name': 'company'
      };

      // Parse data rows
      const leads: LeadContactData[] = [];
      
      for (let i = 1; i < lines.length; i++) {
        const values = lines[i].split(',').map(v => v.trim());
        
        if (values.length !== headers.length) {
          logger.warn(`Row ${i + 1} has ${values.length} values but expected ${headers.length}, skipping`);
          continue;
        }

        const lead: LeadContactData = { email: '' };
        const metadata: Record<string, any> = {};

        headers.forEach((header, index) => {
          const value = values[index];
          const fieldName = fieldMap[header];

          if (fieldName) {
            (lead as any)[fieldName] = value;
          } else if (value) {
            // Store unmapped fields in metadata
            metadata[header] = value;
          }
        });

        // Skip rows without email
        if (!lead.email) {
          logger.warn(`Row ${i + 1} missing email, skipping`);
          continue;
        }

        if (Object.keys(metadata).length > 0) {
          lead.metadata = metadata;
        }

        leads.push(lead);
      }

      logger.info(`Parsed ${leads.length} leads from CSV data`);
      return leads;
    } catch (error: any) {
      logger.error('Error parsing CSV data:', error);
      throw error;
    }
  }

  /**
   * Validate CSV format and structure
   */
  static validateCsvFormat(csvData: string): { isValid: boolean; errors: string[] } {
    const errors: string[] = [];

    try {
      if (!csvData || csvData.trim().length === 0) {
        errors.push('CSV data is empty');
        return { isValid: false, errors };
      }

      const lines = csvData.trim().split('\n');
      
      if (lines.length < 2) {
        errors.push('CSV must contain at least a header row and one data row');
        return { isValid: false, errors };
      }

      // Check header row
      const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
      
      if (!headers.includes('email')) {
        errors.push('CSV must contain an "email" column');
      }

      // Check data consistency
      const headerCount = headers.length;
      for (let i = 1; i < Math.min(lines.length, 11); i++) { // Check first 10 data rows
        const values = lines[i].split(',');
        if (values.length !== headerCount) {
          errors.push(`Row ${i + 1} has ${values.length} columns but header has ${headerCount}`);
        }
      }

      return { isValid: errors.length === 0, errors };
    } catch (error: any) {
      errors.push(`CSV parsing error: ${error.message}`);
      return { isValid: false, errors };
    }
  }

  /**
   * Get comprehensive lead statistics for admin dashboard
   */
  static async getComprehensiveLeadStats(adminId?: string): Promise<{
    totalLeads: number;
    activeLeads: number;
    assignedLeads: number;
    emailedLeads: number;
    availableLeads: number;
    byProduct: Array<{
      productId: string;
      productName: string;
      total: number;
      active: number;
      assigned: number;
      emailed: number;
      available: number;
    }>;
  }> {
    try {
      // Get overall statistics
      const [
        totalLeads,
        activeLeads,
        assignedLeads,
        emailedLeads,
        productStats
      ] = await Promise.all([
        LeadContact.countDocuments(adminId ? { uploadedBy: adminId } : {}),
        LeadContact.countDocuments(adminId ? { uploadedBy: adminId, isActive: true } : { isActive: true }),
        LeadAssignment.countDocuments({ isActive: true }),
        EmailCommunication.distinct('leadId').then(ids => ids.length),
        adminId ? LeadContact.getLeadStatsByAdmin(adminId) : this.getAllProductStats()
      ]);

      const availableLeads = Math.max(0, activeLeads - assignedLeads - emailedLeads);

      return {
        totalLeads,
        activeLeads,
        assignedLeads,
        emailedLeads,
        availableLeads,
        byProduct: productStats
      };
    } catch (error: any) {
      logger.error('Error getting comprehensive lead stats:', error);
      throw error;
    }
  }

  /**
   * Get statistics for all products
   */
  private static async getAllProductStats(): Promise<Array<{
    productId: string;
    productName: string;
    total: number;
    active: number;
    assigned: number;
    emailed: number;
    available: number;
  }>> {
    try {
      const products = await LeadContact.aggregate([
        {
          $group: {
            _id: '$productId',
            total: { $sum: 1 },
            active: { $sum: { $cond: ['$isActive', 1, 0] } }
          }
        },
        {
          $addFields: {
            productObjectId: { $toObjectId: '$_id' }
          }
        },
        {
          $lookup: {
            from: 'products',
            localField: 'productObjectId',
            foreignField: '_id',
            as: 'product'
          }
        },
        { $unwind: '$product' }
      ]);

      const statsPromises = products.map(async (product) => {
        const [assigned, emailedLeadIds] = await Promise.all([
          LeadAssignment.countDocuments({ productId: product._id, isActive: true }),
          EmailCommunication.getEmailedLeadsForProduct(product._id)
        ]);

        const available = Math.max(0, product.active - assigned - emailedLeadIds.length);

        return {
          productId: product._id,
          productName: product.product.name,
          total: product.total,
          active: product.active,
          assigned,
          emailed: emailedLeadIds.length,
          available
        };
      });

      return Promise.all(statsPromises);
    } catch (error: any) {
      logger.error('Error getting all product stats:', error);
      throw error;
    }
  }
}