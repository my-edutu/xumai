import type { AdvancedAssignment } from './advancedContributorService';

type Payload = Record<string, unknown>;
type Operation = 'save' | 'submit';
type Transport = (operation: Operation, revision: number, payload: Payload) => Promise<AdvancedAssignment>;
// RPCs have used both the older assigned/in_progress names and the newer
// accepted/draft names. Keep both editable while treating submitted,
// approved, rejected and cancelled assignments as terminal in the UI.
export const editableAssignment = (status: string) => ['assigned', 'accepted', 'draft', 'in_progress', 'revision'].includes(status);

// Autosave, explicit save, desktop handoff and submit share the server's optimistic revision.
export function createAssignmentWriter(initial: AdvancedAssignment, send: Transport) {
    let current = initial;
    let saved: Payload | undefined;
    let pending = Promise.resolve();
    return function write(operation: Operation, payload: Payload) {
        const result = pending.then(async () => {
            if (!editableAssignment(current.status)) throw new Error('This assignment is closed for editing.');
            if (operation === 'save' && payload === saved) return current;
            current = await send(operation, current.revision, payload);
            saved = payload;
            return current;
        });
        pending = result.then(() => undefined, () => undefined);
        return result;
    };
}
