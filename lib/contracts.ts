export type Passage = { id: string; title: string; excerpt: string };
export type Claim = { text: string; citations: string[] };
export type Result = {
  question: string;
  verdict: 'grounded' | 'insufficient_evidence';
  claims: Claim[];
  findings: Passage[];
  message: string;
};
export type Run = { id: string; question: string; created_at: string; result?: Result };
export type Source = { id: string; title: string; status: 'pending' | 'ready' | 'failed' };
export type Stage = 'retrieve' | 'research' | 'analyze' | 'validate';
export type Progress = { stage: Stage; message: string };
