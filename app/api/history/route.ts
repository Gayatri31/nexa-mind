import { z } from 'zod';
import { authorized, checked, failure, HttpError } from '@/lib/server';

export async function GET(request: Request) {
  try {
    const {client,owner} = await authorized(request);
    const parameters = new URL(request.url).searchParams;
    const id = parameters.get('id');
    if (id) {
      if (!z.uuid().safeParse(id).success) throw new HttpError(400,'Invalid session.');
      const run = checked(await client.from('runs').select('id,question,created_at,result')
        .eq('owner_id',owner).eq('status','complete').eq('id',id).maybeSingle());
      if (!run) throw new HttpError(404,'Session not found.');
      return Response.json(run,{headers:{'Cache-Control':'private, no-store'}});
    }
    const search = parameters.get('q')?.trim().slice(0,120).replace(/[\\%_*]/g, '\\$&');
    let query = client.from('runs').select('id,question,created_at').eq('owner_id',owner).eq('status','complete');
    if (search) query = query.ilike('question',`%${search}%`);
    return Response.json(checked(await query.order('created_at',{ascending:false}).limit(20)),{headers:{'Cache-Control':'private, no-store'}});
  } catch(error) { return failure(error); }
}
