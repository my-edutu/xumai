import type { AdvancedModule } from './advancedContributorService';

export interface AssignmentHandoff { assignmentId:string; module:AdvancedModule }
const modules=new Set(['agent','code','studio']);
const validId=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
export function parseAssignmentHandoff(search:string):AssignmentHandoff|null {
    const params=new URLSearchParams(search);
    const assignmentId=params.get('assignment') ?? '', module=params.get('module') ?? '';
    if (!validId.test(assignmentId) || !modules.has(module)) return null;
    return {assignmentId,module:module as AdvancedModule};
}
export function desktopAssignmentUrl(location:string,handoff:AssignmentHandoff):string {
    const target=new URL('/',location);
    target.searchParams.set('assignment',handoff.assignmentId);
    target.searchParams.set('module',handoff.module);
    return target.href;
}
