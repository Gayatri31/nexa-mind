import { serve } from 'inngest/next';
import { indexDocument, inngest } from '@/lib/indexing';

export const maxDuration = 60;
export const { GET, POST, PUT } = serve({client:inngest,functions:[indexDocument]});
