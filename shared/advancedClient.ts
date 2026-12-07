import { attachMediaLinks, signStoragePaths } from '../supabase/functions/v1/media';
import { uploadAdvancedFile } from '../xum_ai_app/src/services/advancedUpload';
import { deliveryFiles } from '../xum_ai_app/src/services/advancedDelivery';

/** Browser calls use the current user's access token for both SQL and Storage RLS. */
export async function workspaceRequest(url:string,key:string,token:string,admin:boolean,action:string,data:Record<string,any>){
  const headers={apikey:key,Authorization:'Bearer '+token};
  if(action==='model_permission' || action==='model_assistance'){
    const permission=action==='model_permission';
    const endpoint=permission?'/rest/v1/rpc/advanced_model_permission_v1':'/functions/v1/model-assistance';
    const body=permission?{p_project:data.project_id,p_provider:data.provider,p_capability:data.capability,p_agreement:data.agreement??null}:
      {task_id:data.task_id,provider:data.provider,capability:data.capability};
    const response=await fetch(url+endpoint,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();
    if(!response.ok)throw new Error(result.error??result.message??'Model assistance unavailable');
    return result;
  }
  if(action==='upload_input'){
    const file:File=data.file;
    const path=await uploadAdvancedFile({baseUrl:url, bucket:'advanced-inputs', folder:data.project_id,
      name:file.name, file, headers, store:window.localStorage, onProgress:data.onProgress});
    return {path};
  }
  const response=await fetch(url+'/rest/v1/rpc/'+(admin?'advanced_admin_v1':'advanced_portal_v1'),{method:'POST',
    headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({p_action:action,p_data:data})});
  if(!response.ok){const error=await response.json().catch(()=>({}));throw new Error(error.message||'Workspace access denied');}
  const result=await response.json();
  const sign: Parameters<typeof attachMediaLinks>[1] = (bucket, paths, ttl) => signStoragePaths(url, headers, bucket, paths, ttl);
  if(action==='get_task')await attachMediaLinks([result],sign,false);
  if(['results','get_dataset','get_export'].includes(action) && Array.isArray(result.records)) {
    await attachMediaLinks(result.records,sign,true);
  }
  if(action==='get_export')return {...result,files:await deliveryFiles(result)};
  return result;
}
