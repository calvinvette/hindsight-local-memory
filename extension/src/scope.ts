export type ScopeChoice = 'project' | 'global' | 'both';
export type MemoryScope = 'project' | 'global';

export interface Target {
  scope: MemoryScope;
  params: Record<string, unknown>;
}

export interface ScopeInput {
  databasePath?: string;
  projectRoot?: string;
}

export class NoProjectError extends Error {
  constructor() {
    super('Open a folder to use project memory, or search global memory instead.');
    this.name = 'NoProjectError';
  }
}

/**
 * Map the requested scope to concrete bridge targets. An explicit database path
 * overrides scope; "both" without a project falls back to global only.
 */
export function resolveTargets(choice: ScopeChoice, input: ScopeInput): Target[] {
  if (input.databasePath) {
    return [{ scope: choice === 'global' ? 'global' : 'project', params: { db_path: input.databasePath } }];
  }
  const project: Target | undefined = input.projectRoot
    ? { scope: 'project', params: { memory_scope: 'project', project_root: input.projectRoot } }
    : undefined;
  const global: Target = { scope: 'global', params: { memory_scope: 'global' } };
  if (choice === 'global') {
    return [global];
  }
  if (choice === 'project') {
    if (!project) {
      throw new NoProjectError();
    }
    return [project];
  }
  return project ? [project, global] : [global];
}

/** A single write target: "both" means project when a project is open. */
export function resolveWriteTarget(choice: ScopeChoice, input: ScopeInput): Target {
  const wanted: ScopeChoice = choice === 'both' ? 'project' : choice;
  try {
    return resolveTargets(wanted, input)[0]!;
  } catch (error) {
    if (error instanceof NoProjectError && choice === 'both') {
      return resolveTargets('global', input)[0]!;
    }
    throw error;
  }
}
