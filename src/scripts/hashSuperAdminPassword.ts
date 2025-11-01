import bcrypt from 'bcryptjs';

/**
 * Utility script to hash super admin password for production use
 * Run with: npx ts-node src/scripts/hashSuperAdminPassword.ts <password>
 */
async function hashSuperAdminPassword() {
  const password = process.argv[2];
  
  if (!password) {
    console.error('Usage: npx ts-node src/scripts/hashSuperAdminPassword.ts <password>');
    process.exit(1);
  }

  try {
    const saltRounds = 12;
    const hashedPassword = await bcrypt.hash(password, saltRounds);
    
    console.log('Original password:', password);
    console.log('Hashed password:', hashedPassword);
    console.log('\nSet this hashed password as SUPER_ADMIN_PASSWORD in your production environment variables.');
    
  } catch (error) {
    console.error('Error hashing password:', error);
    process.exit(1);
  }
}

hashSuperAdminPassword();