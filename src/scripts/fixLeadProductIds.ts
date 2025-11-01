import mongoose from 'mongoose';
import { LeadContact } from '../models/LeadContact';
import { Product } from '../models/Product';
import { logger } from '../utils/logger';

/**
 * Script to fix lead productIds that might be in the wrong format
 * This script will:
 * 1. Find all leads with productIds that don't match existing products
 * 2. Try to match them with products by name or other criteria
 * 3. Update the productIds to the correct ObjectId format
 */

async function fixLeadProductIds() {
  try {
    console.log('Starting lead productId fix...');

    // Get all products
    const products = await Product.find({});
    console.log(`Found ${products.length} products`);

    // Get all leads
    const leads = await LeadContact.find({});
    console.log(`Found ${leads.length} leads`);

    let fixedCount = 0;
    let errorCount = 0;

    for (const lead of leads) {
      try {
        // Check if the productId is a valid ObjectId and exists in products
        const productExists = products.find(p => p._id.toString() === lead.productId);
        
        if (!productExists) {
          console.log(`Lead ${lead._id} has invalid productId: ${lead.productId}`);
          
          // Try to find a matching product by checking if the productId matches the frontend 'id' format
          const matchingProduct = products.find(p => {
            // The frontend sends the 'id' field which is the string representation of _id
            return p._id.toString() === lead.productId || p.id === lead.productId;
          });

          if (matchingProduct) {
            console.log(`Fixing lead ${lead._id}: ${lead.productId} -> ${matchingProduct._id}`);
            await LeadContact.updateOne(
              { _id: lead._id },
              { productId: matchingProduct._id.toString() }
            );
            fixedCount++;
          } else {
            console.log(`No matching product found for lead ${lead._id} with productId: ${lead.productId}`);
            errorCount++;
          }
        }
      } catch (error) {
        console.error(`Error processing lead ${lead._id}:`, error);
        errorCount++;
      }
    }

    console.log(`Fix completed: ${fixedCount} leads fixed, ${errorCount} errors`);

    // Verify the fix by checking lead counts per product
    console.log('\nLead counts per product after fix:');
    for (const product of products) {
      const leadCount = await LeadContact.countDocuments({ 
        productId: product._id.toString(),
        isActive: true 
      });
      console.log(`${product.name}: ${leadCount} active leads`);
    }

  } catch (error) {
    console.error('Error in fixLeadProductIds:', error);
  }
}

// Run the script if called directly
if (require.main === module) {
  // Connect to MongoDB
  const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/referral-system';
  
  mongoose.connect(mongoUri)
    .then(() => {
      console.log('Connected to MongoDB');
      return fixLeadProductIds();
    })
    .then(() => {
      console.log('Script completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('Script failed:', error);
      process.exit(1);
    });
}

export { fixLeadProductIds };