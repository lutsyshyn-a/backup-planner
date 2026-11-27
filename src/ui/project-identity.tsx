import { AudioLines, BookOpen, BrainCircuit, CodeXml, Database, Mail, Orbit, Zap } from 'lucide-react';
import type { ProjectDraft } from '../domain/models';
import { providers } from '../domain/models';

export const projectGlyphs = {
  database: Database,
  envelope: Mail,
  bolt: Zap,
  brain: BrainCircuit,
  orbit: Orbit,
  music: AudioLines,
  book: BookOpen,
  code: CodeXml,
} as const;

export function ProjectGlyph({ color, icon, className = '' }: Pick<ProjectDraft, 'color' | 'icon'> & { className?: string }) {
  const Icon = projectGlyphs[icon];
  return <span className={'project-glyph project-' + color + ' ' + className}><Icon aria-hidden="true" size={17} /></span>;
}

export function ProviderLabel({ provider }: Pick<ProjectDraft, 'provider'>) {
  return (
    <span className={'provider-label provider-' + provider}>
      <span className="provider-dot" aria-hidden="true" />
      {providers[provider]}
    </span>
  );
}
