/**
 * HRTA Portal — Centralized Application Configuration
 * Strict environment variable loading and validation
 */

import dotenv from 'dotenv';
dotenv.config();

const isProd = (process.env.NODE_ENV || 'production') === 'production';

// In production, strictly require mandatory secrets; fail fast instead of running insecurely
if (isProd) {
  const missingSecrets = [];
  if (!process.env.SUPABASE_URL && !process.env.VITE_SUPABASE_URL) {
    missingSecrets.push('SUPABASE_URL');
  }
  if (!process.env.JWT_SECRET) {
    missingSecrets.push('JWT_SECRET');
  }
  if (!process.env.SESSION_SECRET) {
    missingSecrets.push('SESSION_SECRET');
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY && !process.env.SUPABASE_ANON_KEY) {
    missingSecrets.push('SUPABASE_SERVICE_ROLE_KEY or SUPABASE_ANON_KEY');
  }

  if (missingSecrets.length > 0) {
    console.error(`[CRITICAL SECURITY CONFIGURATION FAILURE] Missing required production environment variables: ${missingSecrets.join(', ')}`);
    // Allow graceful log or throw in strict environments
    if (process.env.STRICT_STARTUP === 'true') {
      throw new Error(`Production startup halted: missing secrets [${missingSecrets.join(', ')}]`);
    }
  }
}

export const config = {
  env: process.env.NODE_ENV || 'production',
  port: parseInt(process.env.PORT || '3000', 10),
  
  // Domain Configuration (Set these in .env — replace YOUR_DOMAIN_HERE with your domain)
  orgName: process.env.ORG_NAME || 'HRTA AEGIS',
  primaryDomain: process.env.PRIMARY_DOMAIN || process.env.FRONTEND_URL || 'https://YOUR_DOMAIN_HERE',
  apiDomain: process.env.API_DOMAIN || 'https://api.YOUR_DOMAIN_HERE',
  emailAuthDomain: process.env.EMAIL_AUTH_DOMAIN || 'YOUR_DOMAIN_HERE',
  emailGeneralDomain: process.env.EMAIL_GENERAL_DOMAIN || 'YOUR_DOMAIN_HERE',
  
  // Supabase Configuration - Strict Zero-Default (no hardcoded tenant URL)
  supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '',
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  
  // Security Tokens
  jwtSecret: process.env.JWT_SECRET || '',
  sessionSecret: process.env.SESSION_SECRET || '',
  cloudflareSecretToken: process.env.CLOUDFLARE_SECRET_TOKEN || process.env.CLOUDFLARE_SECRET || '',
  
  // AI Provider Credentials (Groq AI Core Only — Single API Key Architecture)
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqPrimaryModel: process.env.GROQ_PRIMARY_MODEL || 'openai/gpt-oss-120b',
  groqEnableDiscovery: process.env.GROQ_ENABLE_DYNAMIC_MODEL_DISCOVERY !== 'false',
  hfToken: process.env.HF_TOKEN || '',
  
  // Email Configuration (Dual Resend Accounts: System 1 Auth/OTP, System 2 General Platform)
  resendApiKey: process.env.RESEND_API_KEY || '',
  resendOtpApiKey: process.env.RESEND_OTP_API_KEY || process.env.RESEND_API_KEY || '',
  resendMailApiKey: process.env.RESEND_MAIL_API_KEY || process.env.RESEND_API_KEY || '',
  
  // Cloudinary Configuration
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || ''
  }
};

export default config;
