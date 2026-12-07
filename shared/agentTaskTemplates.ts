import type {WorkflowItem, WorkflowField} from '../xum_ai_app/src/services/agentWorkflows';

type Example = {item:WorkflowItem; fields:WorkflowField[]; expected:Record<string,string>};

export const workflowExamples: Record<string, Example> = {
    demo_website:{item:{id:'returns',title:'Returns policy',description:'The demonstration shop accepts unused items within 30 days.'},
        fields:[{id:'answer',label:'Answer from this page'}],expected:{answer:'30 days'}},
    demo_document:{item:{id:'minutes',title:'Meeting notes',description:'Prepare a memo headed Weekly review. The team agreed to publish the schedule on Friday.'},
        fields:[{id:'heading',label:'Document heading'},{id:'body',label:'Document body',multiline:true}],expected:{heading:'Weekly review'}},
    demo_database:{item:{id:'delivery',title:'Delivery slip',description:'The synthetic delivery slip is N-135 for 16 cartons.'},
        fields:[{id:'reference',label:'Delivery reference'},{id:'quantity',label:'Cartons'}],expected:{reference:'N-135',quantity:'16'}},
    demo_support:{item:{id:'ticket-12',title:'Duplicate notification',description:'The sample customer confirmed that disabling the duplicate alert fixed the issue.'},
        fields:[{id:'status',label:'Ticket status',options:['Open','Pending','Resolved']},{id:'reply',label:'Resolution notes',multiline:true}],expected:{status:'Resolved'}},
    demo_store:{item:{id:'pencils',title:'Pencil pack',description:'Stock count shows 18 packs. Put the product in Stationery.'},
        fields:[{id:'category',label:'Product category',options:['Stationery','Home','Electronics']},{id:'stock',label:'Available packs'}],expected:{category:'Stationery',stock:'18'}},
    demo_workboard:{item:{id:'schedule',title:'Publish schedule',description:'Testing is complete. Move this work item to Ready for release.'},
        fields:[{id:'stage',label:'Stage',options:['In progress','In review','Ready for release']},{id:'notes',label:'Handoff notes',multiline:true}],expected:{stage:'Ready for release'}},
    demo_agent_evaluation:{item:{id:'run-27',title:'Calendar exercise',description:'Goal: schedule Friday at noon. The sample agent scheduled Thursday at noon.'},
        fields:[{id:'verdict',label:'Did the agent meet the goal?',options:['Completed','Partially completed','Failed']},{id:'explanation',label:'Evidence from the run',multiline:true}],expected:{verdict:'Failed'}},
};
export function agentExample(environment: string) {
    const example=workflowExamples[environment];
    if (!example) throw new Error('Unknown demonstration application.');
    return {config:{environment,items:[example.item],fields:example.fields},
        rules:{required_outcome:{records:{[example.item.id]:example.expected},saved:true}}};
}
