import NextAuth from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import { createClient } from '@supabase/supabase-js';
import { ADMIN_AREA_ROLES } from '../../../lib/admin-roles';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const clientOptions = {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
};

// Only for database lookups. Never sign in on this client: supabase-js would then send the
// user's token instead of the service role key with every following query.
const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, clientOptions);

export const authOptions = {
  providers: [
    CredentialsProvider({
      name: 'Credentials',
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" }
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error('Email and password required');
        }

        try {
          // Authenticate with Supabase Auth (SSOT for credentials)
          const loginClient = createClient(supabaseUrl, supabaseServiceKey, clientOptions);
          const { data, error } = await loginClient.auth.signInWithPassword({
            email: credentials.email,
            password: credentials.password,
          });

          if (error) {
            console.error('[AUTH] Supabase login error:', error.message);
            throw new Error('Invalid email or password');
          }

          if (!data.user) {
            throw new Error('No user found');
          }

          // admin_users decides who gets in. user_metadata is editable by the user
          // and never grants rights.
          const { data: adminUser, error: adminError } = await supabaseAdmin
            .from('admin_users')
            .select('name, role, "isActive"')
            .eq('id', data.user.id)
            .single();

          if (adminError || !adminUser) {
            console.error('[AUTH] admin_users lookup failed:', adminError?.message || 'no entry');
            throw new Error('No admin access for this account');
          }

          if (adminUser.isActive === false) {
            throw new Error('User account is deactivated');
          }

          if (!ADMIN_AREA_ROLES.includes(adminUser.role)) {
            throw new Error('No admin access for this account');
          }

          const displayName = adminUser.name || 'Admin';
          const role = adminUser.role;

          console.log(`[AUTH] ✅ Login successful: ${data.user.email} (${role})`);

          return {
            id: data.user.id,
            email: data.user.email,
            name: displayName,
            role: role,
          };
        } catch (err) {
          console.error('[AUTH] Authorization failed:', err.message);
          throw err;
        }
      }
    })
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.name = user.name;
        token.role = user.role;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id;
        session.user.name = token.name;
        session.user.role = token.role;
      }
      return session;
    }
  },
  pages: {
    signIn: '/admin/login',
    error: '/admin/login',
  },
  session: {
    strategy: 'jwt',
    maxAge: 8 * 60 * 60, // 8 hours
  },
  secret: process.env.NEXTAUTH_SECRET,
};

export default NextAuth(authOptions);
