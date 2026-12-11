import { createUIMessageStream, createUIMessageStreamResponse } from 'ai';
import { z } from 'zod';
import { answerQuestion, queryEmbedding } from '@/lib/agents';
import type { Passage } from '@/lib/contracts';
import { authorized, checked, failure, HttpError, input, required } from '@/lib/server';

export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const {client,owner} = await authorized(request);
    const parsed = z.object({question:z.string().trim().min(1).max(500)}).safeParse(await input(request,4096));
    if (!parsed.success) throw new HttpError(400,'Enter a question of up to 500 characters.');
    required('OPENAI_API_KEY');
    const {question} = parsed.data;
    const id = crypto.randomUUID();
    const reserved = checked(await client.rpc('reserve_run',{p_owner:owner,p_id:id,p_question:question}));
    if (!reserved) throw new HttpError(429,'Run limit reached. Try again later.');
    const stream = createUIMessageStream({
      onError() {
        return 'The workflow stopped before it could complete. Please try again.';
      },
      async execute({writer}) {
        const signal = AbortSignal.any([request.signal,AbortSignal.timeout(95_000)]);
        try {
          const result = await answerQuestion(question,async query => {
            const embedding = await queryEmbedding(query,signal);
            return checked(await client.rpc('search_chunks',{p_owner:owner,p_query:query,p_embedding:JSON.stringify(embedding)})) as Passage[];
          },event => writer.write({type:'data-progress',data:event}),signal);
          checked(await client.from('runs').update({status:'complete',result}).eq('id',id).eq('owner_id',owner));
          writer.write({type:'data-result',data:{id,result}});
          const text = result.claims.length ? result.claims.map(claim => claim.text).join('\n\n') : result.message;
          writer.write({type:'text-start',id});
          const deltas = text.match(/[^\S\r\n]*\S+(?:[^\S\r\n]+|\n+|$)|\s+/g) || [];
          for (let offset = 0; offset < deltas.length; offset += 5) {
            if (signal.aborted) break;
            writer.write({type:'text-delta',id,delta:deltas.slice(offset,offset+5).join('')});
            await new Promise(resolve => setTimeout(resolve,24));
          }
          writer.write({type:'text-end',id});
        } catch(error) {
          await client.from('runs').update({status:'failed'}).eq('id',id).eq('owner_id',owner).eq('status','pending');
          console.error('NexaMind workflow failure',error instanceof Error ? error.name : 'Database error');
          throw error;
        }
      },
    });
    return createUIMessageStreamResponse({stream});
  } catch(error) { return failure(error); }
}
