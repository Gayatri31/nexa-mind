# NexaMind

NexaMind is a private, retrieval-first knowledge workspace. Each account has its own documents and session history.

## Run locally

1. Use Node.js 22 and run `npm ci`.
2. Copy `.env.example` to `.env.local` and populate it from Supabase, OpenAI, and Inngest. For local development, use the Inngest dev server with `INNGEST_DEV=1`.
3. Apply `supabase/001_init.sql` to a fresh Supabase database. Invite a user through Supabase Auth. Configure a custom SMTP provider and add the application's origin to the Auth redirect allowlist.
4. Run `npm run dev`. Open the app and sign in with the invited email. Run `npm run typecheck` and `npm run build` before deploying.

Paste document text into the workspace and wait for its status to become **Indexed**. Ask a question that the document can answer. The **Findings** and **Structured JSON** views show the approved evidence and output. **Recent sessions** loads saved runs without running the agents again.

## Deploy to Vercel

1. Import `Gayatri31/nexa-mind` as a Next.js project. Select Node.js 22.
2. Configure the production variables in `.env.example`. Set the two `NEXT_PUBLIC_` variables before building because Next.js embeds them in the client bundle. Keep the service-role key, OpenAI key, and Inngest keys server-only.
3. Apply the migration to the production Supabase project. Set the Auth site URL and permitted redirect URLs to the Vercel production origin, configure SMTP, and invite the first user.
4. Deploy from main. Sync the Inngest production environment to `https://<production-origin>/api/inngest` and confirm that it lists the document-indexing function.
5. Sign in, index a document, ask a question with known evidence, open its citation, and reopen the run from history. Confirm that another signed-in account sees an empty workspace. Confirm that an unrelated question yields an insufficient-evidence result.

The current ingestion interface supports pasted text, stored as the original in PostgreSQL. The database expects 1,536-dimensional embeddings. Changing embedding models requires reindexing and, if the dimension differs, a schema migration. Use a managed database backup policy and monitor failed Inngest runs, Vercel errors, and model usage.

## Architecture

```mermaid
flowchart TD
    UI[Next.js workspace] --> Auth[Supabase Auth]
    UI --> API[Authenticated API]
    API --> DB[(PostgreSQL and pgvector)]
    API --> Queue[Inngest indexing job]
    Queue --> DB
    API --> Retrieve[Hybrid retrieval]
    Retrieve --> DB
    Retrieve --> Research[Research agent]
    Research --> Analysis[Analysis agent]
    Analysis --> Validator[Validation agent]
    Validator -->|One bounded revision| Analysis
    Validator -->|Decision| API
    API -->|Progress and approved answer stream| UI
```

Research selects scoped evidence and may make one follow-up query. Analysis produces claims with passage IDs. Validation compares each claim to the evidence, and server-side checks reject unknown citation IDs or incomplete assessments. The API persists the final result with citation excerpts before streaming approved answer text. Insufficient-evidence results are also saved. The run budget is five starts per minute and 100 per day per account. Document indexing permits five new submissions per minute with a maximum of 100 documents per account.
