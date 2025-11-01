import mongoose, { Document, Schema, Model } from 'mongoose';

export interface ILeadAssignment extends Document {
  _id: string;
  leadId: string;
  marketerId: string;
  productId: string;
  assignedAt: Date;
  expiresAt: Date;
  isActive: boolean;
  emailSent: boolean;
  emailSentAt?: Date;
  releasedAt?: Date;
  releaseReason?: 'expired' | 'completed' | 'manual';
  createdAt: Date;
  updatedAt: Date;

  // Methods
  markEmailSent(): Promise<ILeadAssignment>;
  releaseAssignment(reason: 'expired' | 'completed' | 'manual'): Promise<ILeadAssignment>;
  extendExpiration(hours: number): Promise<ILeadAssignment>;
  isExpired(): boolean;
  getRemainingTime(): number;
}

export interface ILeadAssignmentModel extends Model<ILeadAssignment> {
  createAssignment(leadId: string, marketerId: string, productId: string, availabilityHours?: number): Promise<ILeadAssignment>;
  getMarketerAssignments(marketerId: string, isActive?: boolean, productId?: string): Promise<ILeadAssignment[]>;
  getProductAssignments(productId: string, isActive?: boolean, limit?: number): Promise<ILeadAssignment[]>;
  releaseExpiredAssignments(): Promise<{ releasedCount: number; releasedAssignments: string[] }>;
  getEmailedLeadsForProduct(productId: string): Promise<string[]>;
  isLeadEmailedForProduct(leadId: string, productId: string): Promise<boolean>;
  getAssignmentStats(productId?: string, marketerId?: string): Promise<any>;
  getLeadAssignmentHistory(leadId: string): Promise<ILeadAssignment[]>;
  bulkAssignLeads(leadIds: string[], marketerId: string, productId: string, availabilityHours?: number): Promise<{ assignedCount: number; assignments: ILeadAssignment[] }>;
}

const leadAssignmentSchema = new Schema<ILeadAssignment>({
  leadId: {
    type: String,
    ref: 'LeadContact',
    required: [true, 'Lead ID is required'],
    index: true
  },
  marketerId: {
    type: String,
    ref: 'User',
    required: [true, 'Marketer ID is required'],
    index: true
  },
  productId: {
    type: String,
    ref: 'Product',
    required: [true, 'Product ID is required'],
    index: true
  },
  assignedAt: {
    type: Date,
    default: Date.now,
    required: true
  },
  expiresAt: {
    type: Date,
    required: [true, 'Expiration date is required'],
    index: true
  },
  isActive: {
    type: Boolean,
    default: true,
    index: true
  },
  emailSent: {
    type: Boolean,
    default: false,
    index: true
  },
  emailSentAt: {
    type: Date,
    default: null
  },
  releasedAt: {
    type: Date,
    default: null
  },
  releaseReason: {
    type: String,
    enum: ['expired', 'completed', 'manual'],
    default: null
  }
}, {
  timestamps: true,
  toJSON: {
    transform: function(doc, ret) {
      ret.id = ret._id;
      delete (ret as any)._id;
      delete (ret as any).__v;
      return ret;
    }
  }
});

// Compound indexes for performance and business logic
leadAssignmentSchema.index({ leadId: 1, productId: 1, isActive: 1 }); // Ensure one active assignment per lead per product
leadAssignmentSchema.index({ marketerId: 1, isActive: 1, assignedAt: -1 });
leadAssignmentSchema.index({ productId: 1, isActive: 1, expiresAt: 1 });
leadAssignmentSchema.index({ isActive: 1, expiresAt: 1 }); // For cleanup jobs
leadAssignmentSchema.index({ emailSent: 1, productId: 1 });

// Method to mark email as sent
leadAssignmentSchema.methods.markEmailSent = async function(this: ILeadAssignment): Promise<ILeadAssignment> {
  this.emailSent = true;
  this.emailSentAt = new Date();
  await this.save();
  return this;
};

// Method to release the assignment
leadAssignmentSchema.methods.releaseAssignment = async function(
  this: ILeadAssignment,
  reason: 'expired' | 'completed' | 'manual'
): Promise<ILeadAssignment> {
  this.isActive = false;
  this.releasedAt = new Date();
  this.releaseReason = reason;
  await this.save();
  return this;
};

// Method to extend expiration time
leadAssignmentSchema.methods.extendExpiration = async function(this: ILeadAssignment, hours: number): Promise<ILeadAssignment> {
  this.expiresAt = new Date(this.expiresAt.getTime() + hours * 60 * 60 * 1000);
  await this.save();
  return this;
};

// Method to check if assignment is expired
leadAssignmentSchema.methods.isExpired = function(this: ILeadAssignment): boolean {
  return new Date() > this.expiresAt;
};

// Method to get remaining time in milliseconds
leadAssignmentSchema.methods.getRemainingTime = function(this: ILeadAssignment): number {
  const now = new Date().getTime();
  const expiry = this.expiresAt.getTime();
  return Math.max(0, expiry - now);
};

// Static method to create a new assignment
leadAssignmentSchema.statics.createAssignment = async function(
  leadId: string,
  marketerId: string,
  productId: string,
  availabilityHours: number = 24
) {
  // Check if there's already an active assignment for this lead and product
  const existingAssignment = await this.findOne({
    leadId,
    productId,
    isActive: true
  });
  
  if (existingAssignment) {
    throw new Error('Lead is already assigned for this product');
  }
  
  const assignment = new this({
    leadId,
    marketerId,
    productId,
    assignedAt: new Date(),
    expiresAt: new Date(Date.now() + availabilityHours * 60 * 60 * 1000),
    isActive: true
  });
  
  await assignment.save();
  return assignment;
};

// Static method to get active assignments for a marketer
leadAssignmentSchema.statics.getMarketerAssignments = function(
  marketerId: string,
  isActive: boolean = true,
  productId?: string
) {
  const query: any = { marketerId, isActive };
  if (productId) {
    query.productId = productId;
  }
  
  return this.find(query)
    .sort({ assignedAt: -1 })
    .populate('leadId', 'email firstName lastName phone company')
    .populate('productId', 'name category')
    .exec();
};

// Static method to get assignments for a product
leadAssignmentSchema.statics.getProductAssignments = function(
  productId: string,
  isActive?: boolean,
  limit?: number
) {
  const query: any = { productId };
  if (isActive !== undefined) {
    query.isActive = isActive;
  }
  
  const queryBuilder = this.find(query)
    .sort({ assignedAt: -1 })
    .populate('leadId', 'email firstName lastName phone company')
    .populate('marketerId', 'firstName lastName email');
  
  if (limit) {
    queryBuilder.limit(limit);
  }
  
  return queryBuilder.exec();
};

// Static method to release expired assignments
leadAssignmentSchema.statics.releaseExpiredAssignments = async function() {
  const expiredAssignments = await this.find({
    isActive: true,
    expiresAt: { $lt: new Date() },
    emailSent: false // Only release if email wasn't sent
  });
  
  const releasePromises = expiredAssignments.map((assignment: ILeadAssignment) => 
    assignment.releaseAssignment('expired')
  );
  
  await Promise.all(releasePromises);
  
  return {
    releasedCount: expiredAssignments.length,
    releasedAssignments: expiredAssignments.map((a: ILeadAssignment) => a._id)
  };
};

// Static method to get leads that have been emailed for a product
leadAssignmentSchema.statics.getEmailedLeadsForProduct = function(productId: string) {
  return this.find({
    productId,
    emailSent: true
  }).distinct('leadId');
};

// Static method to check if a lead has been emailed for a product
leadAssignmentSchema.statics.isLeadEmailedForProduct = async function(
  leadId: string,
  productId: string
): Promise<boolean> {
  const assignment = await this.findOne({
    leadId,
    productId,
    emailSent: true
  });
  
  return !!assignment;
};

// Static method to get assignment statistics
leadAssignmentSchema.statics.getAssignmentStats = function(productId?: string, marketerId?: string) {
  const matchStage: any = {};
  if (productId) matchStage.productId = productId;
  if (marketerId) matchStage.marketerId = marketerId;
  
  return this.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        active: { $sum: { $cond: ['$isActive', 1, 0] } },
        emailSent: { $sum: { $cond: ['$emailSent', 1, 0] } },
        expired: { 
          $sum: { 
            $cond: [
              { 
                $and: [
                  { $eq: ['$isActive', false] },
                  { $eq: ['$releaseReason', 'expired'] }
                ]
              }, 
              1, 
              0
            ] 
          } 
        },
        completed: { 
          $sum: { 
            $cond: [
              { 
                $and: [
                  { $eq: ['$isActive', false] },
                  { $eq: ['$releaseReason', 'completed'] }
                ]
              }, 
              1, 
              0
            ] 
          } 
        }
      }
    }
  ]).then(results => results[0] || { 
    total: 0, 
    active: 0, 
    emailSent: 0, 
    expired: 0, 
    completed: 0 
  });
};

// Static method to get assignment history for a lead
leadAssignmentSchema.statics.getLeadAssignmentHistory = function(leadId: string) {
  return this.find({ leadId })
    .sort({ assignedAt: -1 })
    .populate('marketerId', 'firstName lastName email')
    .populate('productId', 'name category')
    .exec();
};

// Static method to bulk assign leads to a marketer
leadAssignmentSchema.statics.bulkAssignLeads = async function(
  leadIds: string[],
  marketerId: string,
  productId: string,
  availabilityHours: number = 24
) {
  // Check for existing active assignments
  const existingAssignments = await this.find({
    leadId: { $in: leadIds },
    productId,
    isActive: true
  });
  
  if (existingAssignments.length > 0) {
    const assignedLeadIds = existingAssignments.map((a: ILeadAssignment) => a.leadId);
    throw new Error(`Some leads are already assigned: ${assignedLeadIds.join(', ')}`);
  }
  
  const assignments = leadIds.map(leadId => ({
    leadId,
    marketerId,
    productId,
    assignedAt: new Date(),
    expiresAt: new Date(Date.now() + availabilityHours * 60 * 60 * 1000),
    isActive: true
  }));
  
  const createdAssignments = await this.insertMany(assignments);
  
  return {
    assignedCount: createdAssignments.length,
    assignments: createdAssignments
  };
};

export const LeadAssignment = mongoose.model<ILeadAssignment, ILeadAssignmentModel>('LeadAssignment', leadAssignmentSchema);