import { createClient } from '@supabase/supabase-js';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing server configuration: ${name}`);
  return value;
}

export function db() {
  return createClient(required('NEXT_PUBLIC_SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function authorized(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw new HttpError(401, 'Sign in to continue.');
  const client = db();
  const { data, error } = await client.auth.getUser(token);
  if (error && (!error.status || error.status >= 500)) throw error;
  if (!data.user) throw new HttpError(401, 'Your session expired. Sign in again.');
  return { client, owner: data.user.id };
}

export function checked<T>({data,error}: { data: T; error: unknown }) {
  if (error) throw error;
  return data;
}

export function failure(error: unknown) {
  if (error instanceof HttpError) return Response.json({error:error.message},{status:error.status});
  console.error('NexaMind service failure', error instanceof Error ? error.name : 'Database error');
  return Response.json({error:'The service could not complete the request. Please try again.'},{status:500});
}

export async function input(request: Request, limit: number): Promise<unknown> {
  if (!request.body) throw new HttpError(400,'A JSON body is required.');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let raw = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new HttpError(413,'The request is too large.');
    }
    raw += decoder.decode(value,{stream:true});
  }
  try { return JSON.parse(raw + decoder.decode()); }
  catch { throw new HttpError(400,'Invalid JSON.'); }
}
