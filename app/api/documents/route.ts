import { z } from 'zod';
import { inngest } from '@/lib/indexing';
import { authorized, checked, failure, HttpError, input } from '@/lib/server';

const source = z.object({ title:z.string().trim().min(1).max(150), body:z.string().trim().min(1).max(30_000) });

export async function GET(request: Request) {
  try {
    const {client,owner} = await authorized(request);
    return Response.json(checked(await client.from('documents').select('id,title,status').eq('owner_id',owner).order('created_at',{ascending:false}).limit(100)),{headers:{'Cache-Control':'private, no-store'}});
  } catch(error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const {client,owner} = await authorized(request);
    const parsed = source.safeParse(await input(request,192_000));
    if (!parsed.success) throw new HttpError(400,'Enter a title and up to 30,000 characters of document text.');
    const id = checked(await client.rpc('reserve_document',{p_owner:owner,p_title:parsed.data.title,p_body:parsed.data.body}));
    if (!id) throw new HttpError(429,'Document limit reached. You can index five documents per minute and store up to 100.');
    try {
      await inngest.send({name:'nexamind/document.index',id,data:{id}});
    } catch (error) {
      checked(await client.from('documents').update({status:'failed'}).eq('owner_id',owner).eq('id',id).eq('status','pending'));
      throw error;
    }
    return Response.json({id,title:parsed.data.title,status:'pending'},{status:202});
  } catch(error) { return failure(error); }
}

export async function PATCH(request: Request) {
  try {
    const {client,owner} = await authorized(request);
    const parsed = z.object({id:z.uuid()}).safeParse(await input(request,1024));
    if (!parsed.success) throw new HttpError(400,'Invalid document.');
    const id = parsed.data.id;
    const updated = checked(await client.from('documents').update({status:'pending'})
      .eq('id',id).eq('owner_id',owner).eq('status','failed').select('id').maybeSingle());
    if (!updated) throw new HttpError(409,'This document is not available to retry.');
    try {
      await inngest.send({name:'nexamind/document.index',data:{id}});
    } catch(error) {
      checked(await client.from('documents').update({status:'failed'}).eq('owner_id',owner).eq('id',id).eq('status','pending'));
      throw error;
    }
    return Response.json({id,status:'pending'},{status:202});
  } catch(error) { return failure(error); }
}
