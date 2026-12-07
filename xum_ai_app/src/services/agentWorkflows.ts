export interface WorkflowField { id: string; label: string; options?: string[]; multiline?: boolean }
export interface WorkflowItem { id: string; title: string; description: string; values?: Record<string,string> }
export interface WorkflowDefinition { environment: string; items: WorkflowItem[]; fields: WorkflowField[] }
export interface WorkflowAction { application: string; action_type: 'search'|'select_item'|'edit_field'|'save'; target: string;
    timestamp_ms: number; result:'success'; field?: string; value?: string }
export interface WorkflowOutcome { records:Record<string,Record<string,string>>; saved:boolean }

export const workflowTitles: Record<string,string> = {
    demo_website: 'Knowledge site',
    demo_document: 'Document editor',
    demo_database: 'Data-entry desk',
    demo_support: 'Support tickets',
    demo_store: 'Store inventory',
    demo_workboard: 'Project workboard',
    demo_agent_evaluation: 'Agent run evaluation',
};

export function initialWorkflow(definition: WorkflowDefinition): WorkflowOutcome {
    return {records:Object.fromEntries(definition.items.map(item=>[item.id,{...item.values}])),saved:false};
}
