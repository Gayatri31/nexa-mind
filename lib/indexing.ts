import { embedMany } from 'ai';
import { Inngest } from 'inngest';
import { embeddingModel } from './agents';
import { checked, db } from './server';

export const inngest = new Inngest({id:'nexamind'});

export function chunkText(value: string) {
  const words = value.trim().split(/\s+/);
  const chunks: string[] = [];
  let start = 0;
  while (start < words.length) {
    let end = start;
    let length = 0;
    while (end < words.length && end-start < 220 && length + words[end].length < 1600) {
      length += words[end].length + 1;
      end++;
    }
    if (end === start) {
      const token = words[start];
      for (let offset = 0; offset < token.length; offset += 1400) chunks.push(token.slice(offset,offset+1400));
      start++;
      continue;
    }
    chunks.push(words.slice(start,end).join(' '));
    if (end === words.length) break;
    start = end - Math.min(30,Math.floor((end-start)/4));
  }
  return chunks;
}

export const indexDocument = inngest.createFunction({
  id:'index-document',
  retries:3,
  onFailure: async ({event}) => {
    const id = event.data.event.data.id as string;
    checked(await db().from('documents').update({status:'failed'}).eq('id',id).eq('status','pending'));
  },
}, {event:'nexamind/document.index'}, async ({event,step}) => {
  const id = event.data.id as string;
  const document = await step.run('read-document', async () => checked(
    await db().from('documents').select('body,status').eq('id',id).maybeSingle().overrideTypes<{body:string;status:string}>()
  ));
  if (!document || document.status === 'ready') return;
  const snippets = chunkText(document.body);
  const vectors = await step.run('embed-chunks', async () => (await embedMany({
    model:embeddingModel(), values:snippets, maxRetries:0, abortSignal:AbortSignal.timeout(45_000),
  })).embeddings);
  await step.run('publish-index', async () => {
    checked(await db().rpc('finish_index',{p_id:id,p_chunks:snippets.map((excerpt,position) => ({
      position, excerpt, embedding:vectors[position],
    }))}));
  });
});
