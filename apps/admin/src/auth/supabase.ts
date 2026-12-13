import { createClient } from '@supabase/supabase-js';
import { previewAuthClient } from '../preview/auth-stub';
import { PREVIEW } from '../preview/flag';

export const supabase = PREVIEW
  ? previewAuthClient()
  : createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
