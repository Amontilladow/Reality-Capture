export type MascotResultKind = 'flow' | 'faq' | 'glossary' | 'page' | 'live' | 'suggest' | 'fallback' | 'handoff' | 'greeting' | 'thanks' | 'goodbye' | 'smalltalk';
export interface MascotContext { projectId?: string; isAdmin?: boolean; lang?: 'en' | 'ar'; returning?: boolean; }
export interface MascotResult { kind: MascotResultKind; text: string; title?: string; steps?: string[]; watchOut?: string[]; link?: string | null; helpLink?: string; page?: string; suggestions?: Array<{id:string;label:string}>; }
export interface MascotOptions { userName?: string; fetchJson?: (path: string) => Promise<any>; onUnanswered?: (question: string) => void; }
export interface Mascot { ask(question: string, context?: MascotContext): Promise<MascotResult>; open(id: string, context?: MascotContext): {id:string;name:string;url:string;group:string} | null; greet(context?: MascotContext): Promise<MascotResult>; tip(pageId?: string, context?: MascotContext): {id:string;text:string;page:string} | null; search(query: string, context?: MascotContext, limit?: number): Array<{id:string;score:number;title:string;kind:string}>; }
export function createMascot(knowledge: any, options?: MascotOptions): Mascot;
