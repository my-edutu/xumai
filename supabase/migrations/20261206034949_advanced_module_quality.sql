begin;
set local search_path = xum_advanced, pg_catalog;

create function text_value(j jsonb) returns boolean language sql immutable as $$
 select coalesce(jsonb_typeof(j)='string' and length(trim(j#>>'{}'))>0,false)
$$;
create function score_value(j jsonb,lo numeric,hi numeric) returns boolean language sql immutable as $$
 select case when jsonb_typeof(j)='number' then (j::text)::numeric between lo and hi else false end
$$;
create function list_value(j jsonb) returns boolean language sql immutable as $$
 select case when jsonb_typeof(j)='array' then jsonb_array_length(j)>0 else false end
$$;

-- Compare reviewer reference boxes in original pixels, on the same video frame.
create function box_iou(a jsonb,b jsonb) returns numeric language sql immutable strict
set search_path=pg_catalog as $$
 with boxes as (select (a->>'x')::numeric ax,(a->>'y')::numeric ay,
   (a->>'width')::numeric aw,(a->>'height')::numeric ah,
   (b->>'x')::numeric bx,(b->>'y')::numeric by,(b->>'width')::numeric bw,(b->>'height')::numeric bh),
 overlap as (select aw*ah+bw*bh total,
   greatest(0,least(ax+aw,bx+bw)-greatest(ax,bx)) *
   greatest(0,least(ay+ah,by+bh)-greatest(ay,by)) intersection from boxes)
 select intersection/nullif(total-intersection,0) from overlap
$$;

create function studio_box_agreement(reference_boxes jsonb,annotations jsonb,minimum_iou numeric)
returns jsonb language plpgsql immutable set search_path=pg_catalog,xum_advanced as $$
declare
 pair record; used_refs integer[]:='{}'; used_labels integer[]:='{}';
 tracks jsonb:='{}'; mismatched_classes integer:=0; inconsistent_tracks integer:=0;
 score_sum numeric:=0; label_count integer; expected_count integer:=jsonb_array_length(reference_boxes);
begin
 select count(*) into label_count from jsonb_array_elements(annotations) a
 where a->>'type' in ('bounding_box','tracking_box');
 for pair in
   with refs as (select value b,ordinality i from jsonb_array_elements(reference_boxes) with ordinality),
   labels as (select value b,ordinality i from jsonb_array_elements(annotations) with ordinality
     where value->>'type' in ('bounding_box','tracking_box')),
   candidates as (
     select refs.i ref,labels.i label,box_iou(refs.b,labels.b) iou,
       refs.b->>'class'=labels.b->>'class' same_class, refs.b->>'track_id' ref_track,
       coalesce(labels.b->>'track_id',labels.b->>'object_id') label_track
     from refs join labels on (refs.b->'frame') is not distinct from (labels.b->'frame')
   ) select * from candidates where iou>=minimum_iou order by iou desc,same_class desc,ref,label
 loop
   if pair.ref=any(used_refs) or pair.label=any(used_labels) then continue; end if;
   used_refs:=array_append(used_refs,pair.ref::int); used_labels:=array_append(used_labels,pair.label::int);
   score_sum:=score_sum+pair.iou;
   if not pair.same_class then mismatched_classes:=mismatched_classes+1; end if;
   if pair.ref_track is not null then
     if tracks ? pair.ref_track and tracks->>pair.ref_track is distinct from pair.label_track then
       inconsistent_tracks:=inconsistent_tracks+1;
     else tracks:=tracks||jsonb_build_object(pair.ref_track,pair.label_track); end if;
   end if;
 end loop;
 return jsonb_build_object('matched',cardinality(used_refs),'missing',expected_count-cardinality(used_refs),
   'extra',label_count-cardinality(used_labels),'class_mismatches',mismatched_classes,
   'track_mismatches',inconsistent_tracks,'mean_matched_iou',round(score_sum/nullif(cardinality(used_refs),0),4),
   'minimum_iou',minimum_iou);
end $$;

-- Bounded JSON Schema subset used by campaign-defined output contracts.
create function schema_matches(spec jsonb, specimen jsonb, depth int default 0) returns boolean
language plpgsql immutable set search_path=pg_catalog,xum_advanced as $$
declare entry record; item jsonb; kind text;
begin
 if spec='{}' then return true; end if;
 if depth>16 or jsonb_typeof(spec) is distinct from 'object' then return false; end if;
 if spec?'enum' and not exists(select from jsonb_array_elements(spec->'enum') v where v=specimen) then return false; end if;
 kind:=spec->>'type';
 if kind='integer' then
   if jsonb_typeof(specimen) is distinct from 'number' or (specimen::text)::numeric<>trunc((specimen::text)::numeric) then return false; end if;
 elsif kind is not null and jsonb_typeof(specimen) is distinct from kind then return false; end if;
 case jsonb_typeof(specimen)
 when 'object' then
   if exists(select from jsonb_array_elements_text(spec->'required') r where not specimen?r) then return false; end if;
   if spec->'additionalProperties'='false' and exists(select from jsonb_object_keys(specimen) k where not coalesce(spec->'properties','{}')?k) then return false; end if;
   for entry in select * from jsonb_each(spec->'properties') loop
     if specimen?entry.key and not schema_matches(entry.value,specimen->entry.key,depth+1) then return false; end if;
   end loop;
 when 'array' then
   if jsonb_array_length(specimen)<coalesce((spec->>'minItems')::int,0) or jsonb_array_length(specimen)>coalesce((spec->>'maxItems')::int,2147483647) then return false; end if;
   if spec?'items' then for item in select value from jsonb_array_elements(specimen) loop
     if not schema_matches(spec->'items',item,depth+1) then return false; end if;
   end loop; end if;
 when 'string' then
   if length(specimen#>>'{}') not between coalesce((spec->>'minLength')::int,0) and coalesce((spec->>'maxLength')::int,2147483647) then return false; end if;
 when 'number' then
   if (specimen::text)::numeric<(spec->>'minimum')::numeric or (specimen::text)::numeric>(spec->>'maximum')::numeric then return false; end if;
 else null;
 end case;
 return true;
end $$;

-- COCO run lengths alternate background and foreground in source-pixel order.
create function studio_mask_valid(runs jsonb, pixels numeric) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select case when jsonb_typeof(runs)='array' then
   (select count(*)>1 and bool_and(case when jsonb_typeof(run)='number' then
     (run::text)::numeric=trunc((run::text)::numeric) and (run::text)::numeric>=case when i=1 then 0 else 1 end
     else false end) and sum(case when jsonb_typeof(run)='number' then (run::text)::numeric end)=pixels
    from jsonb_array_elements(runs) with ordinality v(run,i))
   else false end
$$;

create function valid_workflow_definition(c jsonb, rules jsonb) returns boolean language plpgsql immutable
set search_path=pg_catalog,xum_advanced as $$
declare fld jsonb; it jsonb; fields jsonb:='{}'; ids jsonb:='{}'; k text; val jsonb; expected jsonb:=rules->'required_outcome'->'records';
begin
 if coalesce(c->>'environment','') not in ('demo_website','demo_document','demo_database','demo_support','demo_store','demo_workboard','demo_agent_evaluation')
   or not list_value(c->'fields') or not list_value(c->'items') or jsonb_typeof(expected) is distinct from 'object' or expected='{}' then return false; end if;
 if jsonb_array_length(c->'fields')>30 or jsonb_array_length(c->'items')>250 then return false; end if;
 for fld in select value from jsonb_array_elements(c->'fields') loop
   k:=fld->>'id';
   if coalesce(k,'') !~ '^[a-z][a-z0-9_-]{0,63}$' or k in ('constructor','prototype') or fields?k or not text_value(fld->'label') then return false; end if;
   if fld?'options' and (not list_value(fld->'options') or exists(select from jsonb_array_elements(fld->'options') v where not text_value(v))) then return false; end if;
   fields:=fields||jsonb_build_object(k,fld);
 end loop;
 for it in select value from jsonb_array_elements(c->'items') loop
   k:=it->>'id';
   if coalesce(k,'') !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' or k in ('constructor','prototype') or ids?k or not text_value(it->'title')
     or not text_value(it->'description') or (it?'values' and jsonb_typeof(it->'values')<>'object') then return false; end if;
   ids:=ids||jsonb_build_object(k,true);
   for k,val in select * from jsonb_each(coalesce(it->'values','{}')) loop
     if not fields?k or jsonb_typeof(val)<>'string' then return false; end if;
   end loop;
 end loop;
 for k,it in select * from jsonb_each(expected) loop
   if not ids?k or jsonb_typeof(it)<>'object' or it='{}' then return false; end if;
   for k,val in select * from jsonb_each(it) loop
     if not fields?k or jsonb_typeof(val)<>'string' or ((fields->k)?'options' and not ((fields->k->'options') @> jsonb_build_array(val))) then return false; end if;
   end loop;
 end loop;
 return true;
end $$;

-- Rebuild the final artifact from the recorded edits, then apply the private campaign outcome.
create function replay_workflow(c jsonb,p jsonb) returns boolean language plpgsql immutable set search_path=pg_catalog,xum_advanced as $$
declare items jsonb; fields jsonb; e jsonb; target text; field_id text; opened text; saved boolean:=false; edited boolean:=false;
begin
 if p->>'environment' is distinct from c->>'environment' or not list_value(p->'events') then return false; end if;
 select jsonb_object_agg(x->>'id',coalesce(x->'values','{}')) into items from jsonb_array_elements(c->'items') x;
 select jsonb_object_agg(x->>'id',x) into fields from jsonb_array_elements(c->'fields') x;
 for e in select value from jsonb_array_elements(p->'events') loop
   target:=e->>'target'; field_id:=e->>'field';
   if e->>'result' is distinct from 'success' then return false; end if;
   case e->>'action_type'
   when 'search' then
     if target<>'items' or jsonb_typeof(e->'value') is distinct from 'string' then return false; end if;
   when 'select_item' then
     if not items?target then return false; end if;
     opened:=target;
   when 'edit_field' then
     if opened is distinct from target or not fields?coalesce(field_id,'') or jsonb_typeof(e->'value') is distinct from 'string'
       or length(e->>'value')>4096 then return false; end if;
     if (fields->field_id)?'options' and not ((fields->field_id->'options')@>jsonb_build_array(e->'value')) then return false; end if;
     items:=jsonb_set(items,array[target,field_id],e->'value');saved:=false;edited:=true;
   when 'save' then
     if target<>'workspace' then return false; end if;
     saved:=true;
   else return false;
   end case;
 end loop;
 return saved and edited and p->'outcome'=jsonb_build_object('saved',true,'records',items);
end $$;

create function check_task(t tasks) returns void language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare c jsonb:=t.config; r jsonb:=t.rules; v jsonb;
begin
 if c->>'origin'='ai_generated' and r->>'verified_by_expert' is distinct from 'true' then
   raise exception 'Expert verification is required before publishing generated tasks'; end if;
 if t.module='shield' and (not text_value(c->'policy_version') or not text_value(c->'policy')) then
   raise exception 'Include the applicable safety policy and its version'; end if;
 if t.module='synthetic' and (not list_value(c->'assets') or jsonb_array_length(c->'assets')<2 or not text_value(c->'prompt')) then
   raise exception 'Synthetic comparison requires a prompt and at least two candidates'; end if;
 if t.module='synthetic' then
   if exists(select from jsonb_array_elements(c->'assets') x group by coalesce(x->>'id',x->>'asset_id') having count(*)>1) then
     raise exception 'Synthetic candidate identifiers must be unique'; end if;
   for v in select value from jsonb_array_elements(c->'assets') loop
     if not text_value(coalesce(v->'id',v->'asset_id')) or coalesce(v->>'id',v->>'asset_id') in ('both_acceptable','both_rejected')
       or not (v ?| array['text','content','messages','conversation','labels','annotations','path','input_path','url','preview_url']) then
       raise exception 'Supply each candidate with a distinct identifier and content or a media reference'; end if;
   end loop;
 end if;
 if t.module='studio' and (not text_value(c->'asset_id') or not list_value(c->'classes')) then
   raise exception 'Define the Studio asset and permitted classes'; end if;
 if t.module='studio' and r?'reference_boxes' then
   if jsonb_typeof(r->'reference_boxes') is distinct from 'array' or jsonb_array_length(r->'reference_boxes')>500
      or not score_value(coalesce(r->'minimum_iou','0.5'),0.00001,1) then
     raise exception 'Provide up to 500 reference boxes and a minimum IoU above zero and at most one'; end if;
   for v in select value from jsonb_array_elements(r->'reference_boxes') loop
     if not coalesce(c->'classes' ? (v->>'class'),false) or not score_value(v->'x',0,1000000)
       or not score_value(v->'y',0,1000000) or not score_value(v->'width',0.00001,1000000)
       or not score_value(v->'height',0.00001,1000000) then raise exception 'Invalid Studio reference box'; end if;
   end loop;
 end if;
 if t.module='robotics' and (
    (c?'minimum_width' and not score_value(c->'minimum_width',1,32768)) or
    (c?'minimum_height' and not score_value(c->'minimum_height',1,32768)) or
    (c?'video_resolution' and coalesce(c->>'video_resolution','') !~ '^[1-9][0-9]{1,3}p$')) then
   raise exception 'Use positive minimum dimensions and a resolution such as 1080p'; end if;
 if t.module='code' then perform check_code_task(c,r); end if;
 if t.module='agent' then
   if coalesce(c->>'environment','demo_spreadsheet')='demo_spreadsheet' then
     if not list_value(c->'rows') or exists(select from jsonb_array_elements(c->'rows') item
       where not text_value(item->'product') or jsonb_typeof(item->'revenue') is distinct from 'number') then raise exception 'Define products and numeric sales in the demonstration spreadsheet'; end if;
   elsif not valid_workflow_definition(c,r) then raise exception 'Define the demonstration application, items, editable fields and required outcome'; end if;
 end if;
end $$;

-- Only listed fields can reach a dataset; rights, identities, scores and job results come from the server.
create function payload_uses_asset(p jsonb, object_path text) returns boolean language sql immutable set search_path=pg_catalog as $$
 select coalesce(p->>'video_path'=object_path,false) or exists(
   select from jsonb_array_elements(case when jsonb_typeof(p->'attachments')='array' then p->'attachments' else '[]'::jsonb end) item
   where coalesce(item->>'path',item#>>'{}')=object_path)
$$;

create function checked_payload(t tasks,a assignments,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog,xum_advanced as $$
declare v jsonb; last_ms numeric:=-1; start_s numeric; end_s numeric; total numeric; k text;
  ok boolean:=true; keys text[]; numeric_answer text; agreement jsonb; code_evidence jsonb; agreement_issue boolean:=false; duplicate boolean; w numeric; h numeric;
begin
 if jsonb_typeof(p) is distinct from 'object' or pg_column_size(p)>2000000 then raise exception 'Invalid submission document'; end if;
 case t.module
 when 'reason' then
   keys:=array['final_answer','solution','alternative_solution','attachments','answer_type','currency'];
   ok:=coalesce((text_value(p->'final_answer') or jsonb_typeof(p->'final_answer')='number') and text_value(p->'solution'),false);
   if p?'attachments' then
     ok:=ok and jsonb_typeof(p->'attachments')='array' and jsonb_array_length(p->'attachments')<=25;
     for v in select value from jsonb_array_elements(p->'attachments') loop
       ok:=ok and exists(select from assets s where s.assignment_id=a.id and s.kind='attachment' and s.path=coalesce(v->>'path',v#>>'{}'));
     end loop;
   end if;
   if t.rules?'expected_answer' then
     if jsonb_typeof(t.rules->'expected_answer')='number' then
       numeric_answer:=regexp_replace(trim(p->>'final_answer'),'[₦$, ]','','g');
       ok:=ok and case when numeric_answer ~ '^-?[0-9]+([.][0-9]+)?$'
          then abs(numeric_answer::numeric-(t.rules->>'expected_answer')::numeric)<=coalesce((t.rules->>'tolerance')::numeric,0) else false end;
     else ok:=ok and lower(trim(p->>'final_answer'))=lower(trim(t.rules->>'expected_answer')); end if;
   end if;
 when 'verify' then
   keys:=array['verdict','sources','explanation','confidence','correction','effective_date'];
   ok:=(p->>'verdict') in ('true','false','partially_true','insufficient_evidence','outdated','ambiguous')
     and text_value(p->'explanation') and score_value(p->'confidence',0,1) and list_value(p->'sources')
     and (p->>'verdict' not in ('false','partially_true','outdated') or text_value(p->'correction'));
   for v in select value from jsonb_array_elements(p->'sources') loop
     ok:=ok and coalesce(v->>'url','') ~ '^https?://[^/[:space:]]+[.][^/[:space:]]+' and text_value(v->'excerpt');
   end loop;
 when 'synthetic' then
   keys:=array['preferred_asset','ratings','defects','correction','ranking','modifications','identified_defects'];
   ok:=jsonb_typeof(p->'ratings')='object' and p->'ratings'<>'{}'::jsonb and
    ((p->>'preferred_asset') in ('both_acceptable','both_rejected') or exists
     (select from jsonb_array_elements(t.config->'assets') s where coalesce(s->>'id',s->>'asset_id')=p->>'preferred_asset'));
   for k,v in select * from jsonb_each(p->'ratings') loop ok:=ok and score_value(v,1,5); end loop;
   if t.config?'rating_dimensions' then ok:=ok and not exists(select from jsonb_array_elements_text(t.config->'rating_dimensions') dim where not ((p->'ratings') ? dim)); end if;
   if p?'ranking' then
     ok:=ok and list_value(p->'ranking') and jsonb_array_length(p->'ranking')=jsonb_array_length(t.config->'assets')
       and (select count(distinct id)=count(*) from jsonb_array_elements_text(p->'ranking') id)
       and not exists(select from jsonb_array_elements_text(p->'ranking') id where not exists(
         select from jsonb_array_elements(t.config->'assets') candidate where coalesce(candidate->>'id',candidate->>'asset_id')=id));
   end if;
 when 'shield' then
   keys:=array['category','severity','explanation','suggested_response','policy_version'];
   ok:=text_value(p->'category') and p->>'severity' in ('safe','minor','major','critical')
    and text_value(p->'explanation') and (p->>'severity'='safe' or text_value(p->'suggested_response'))
    and (not (p?'policy_version') or p->>'policy_version'=t.config->>'policy_version')
    and (not (t.config?'categories') or t.config->'categories' ? (p->>'category'));
 when 'code' then
   code_evidence:=code_submission_checks(t.config,a.id,p);
   -- The specialized check enforces the exact field set for the assigned deliverable.
   keys:=array(select jsonb_object_keys(p));
 when 'agent' then
   keys:=array['events','outcome','environment'];
   ok:=list_value(p->'events') and jsonb_array_length(p->'events')<=5000 and jsonb_typeof(p->'outcome')='object';
   for v in select value from jsonb_array_elements(p->'events') loop
     ok:=ok and v->>'application'=coalesce(t.config->>'environment','demo_spreadsheet') and text_value(v->'action_type') and text_value(v->'target')
       and score_value(v->'timestamp_ms',0,86400000) and (v->>'timestamp_ms')::numeric>=last_ms;
     last_ms:=(v->>'timestamp_ms')::numeric;
   end loop;
   if coalesce(t.config->>'environment','demo_spreadsheet')='demo_spreadsheet' then
     select sum((r->>'revenue')::numeric) into total from jsonb_array_elements(t.config->'rows') r;
     ok:=ok and jsonb_typeof(p->'outcome'->'total')='number' and (p->'outcome'->>'total')::numeric=total;
   else ok:=ok and replay_workflow(t.config,p); end if;
   if t.rules?'required_outcome' then ok:=ok and p->'outcome' @> (t.rules->'required_outcome'); end if;
 when 'robotics' then
   keys:=array['video_path','duration_seconds','objects','actions','keypoints','camera','environment','frames','sensors','quality'];
   ok:=exists(select from assets s where s.assignment_id=a.id and s.path=p->>'video_path' and s.kind='video')
     and score_value(p->'duration_seconds',coalesce((t.config->>'minimum_duration_seconds')::numeric,0.01),coalesce((t.config->>'maximum_duration_seconds')::numeric,86400))
     and list_value(p->'objects') and list_value(p->'actions');
   for v in select value from jsonb_array_elements(p->'actions') loop
     ok:=ok and text_value(v->'action') and score_value(v->'start_seconds',0,(p->>'duration_seconds')::numeric)
       and score_value(v->'end_seconds',0,(p->>'duration_seconds')::numeric) and (v->>'end_seconds')::numeric>(v->>'start_seconds')::numeric;
   end loop;
   for v in select value from jsonb_array_elements(coalesce(p->'frames','[]'::jsonb))
            union all select value from jsonb_array_elements(coalesce(p->'keypoints','[]'::jsonb)) loop
     w:=(p->'camera'->>'width')::numeric; h:=(p->'camera'->>'height')::numeric;
     ok:=ok and w>0 and h>0 and text_value(v->'label') and score_value(v->'timestamp_seconds',0,(p->>'duration_seconds')::numeric)
       and score_value(v->'x',0,w) and score_value(v->'y',0,h);
   end loop;
   for v in select value from jsonb_array_elements(coalesce(p->'frames','[]'::jsonb)) loop
     ok:=ok and score_value(v->'width',0.00001,w-(v->>'x')::numeric) and score_value(v->'height',0.00001,h-(v->>'y')::numeric);
   end loop;
 when 'studio' then
   keys:=array['asset_id','image_width','image_height','annotations','schema_version','duration_seconds','file_name','classes'];
   ok:=p->>'asset_id'=t.config->>'asset_id' and list_value(p->'annotations');
   w:=(p->>'image_width')::numeric; h:=(p->>'image_height')::numeric;
   ok:=ok and (not (t.config?'image_width') or t.config->'image_width'=p->'image_width')
          and (not (t.config?'image_height') or t.config->'image_height'=p->'image_height');
   for v in select value from jsonb_array_elements(p->'annotations') loop
     ok:=ok and text_value(v->'object_id') and text_value(v->'class') and (t.config->'classes') ? (v->>'class');
     if v?'frame' then
       ok:=ok and score_value(v->'frame',0,2147483647) and (v->>'frame')::numeric=trunc((v->>'frame')::numeric);
     end if;
     case v->>'type'
     when 'mask' then ok:=ok and w>0 and h>0 and studio_mask_valid(v->'counts',w*h);
     when 'bounding_box','tracking_box' then
       ok:=ok and w>0 and h>0 and score_value(v->'x',0,w) and score_value(v->'y',0,h)
         and score_value(v->'width',0.00001,w-(v->>'x')::numeric) and score_value(v->'height',0.00001,h-(v->>'y')::numeric);
     when 'polygon','segmentation','keypoint','keypoints' then
       ok:=ok and list_value(v->'points');
       if v->>'type' in ('polygon','segmentation') then ok:=ok and jsonb_array_length(v->'points')>=3; end if;
       for k in select value::text from jsonb_array_elements(v->'points') loop
         ok:=ok and score_value(coalesce(k::jsonb->'x',k::jsonb->0),0,w) and score_value(coalesce(k::jsonb->'y',k::jsonb->1),0,h);
       end loop;
     when 'diarization','transcription','temporal','audio_segment','video_segment' then
       start_s:=(v->>'start_seconds')::numeric; end_s:=(v->>'end_seconds')::numeric;
       ok:=ok and start_s>=0 and end_s>start_s and end_s<=coalesce((t.config->>'duration_seconds')::numeric,(p->>'duration_seconds')::numeric,86400);
     when 'ocr' then ok:=ok and text_value(v->'text');
     else ok:=false;
     end case;
   end loop;
   ok:=ok and (select count(*)=count(distinct (j->>'object_id',coalesce(j->>'frame',''))) from jsonb_array_elements(p->'annotations') j);
 end case;
 if t.config?'output_schema' and not schema_matches(t.config->'output_schema',p) then
   raise exception 'Submission does not match the campaign output schema' using errcode='22023'; end if;
 if ok is distinct from true then raise exception 'Submission failed the % quality rubric. Check the required fields, values and evidence.',t.module using errcode='22023'; end if;
 if t.module='studio' and t.rules?'reference_boxes' then
   if jsonb_array_length(p->'annotations')>2000 then raise exception 'Split this calibration task into smaller frame ranges'; end if;
   agreement:=studio_box_agreement(t.rules->'reference_boxes',p->'annotations',coalesce((t.rules->>'minimum_iou')::numeric,0.5));
   agreement_issue:=(agreement->>'missing')::int+(agreement->>'extra')::int+
     (agreement->>'class_mismatches')::int+(agreement->>'track_mismatches')::int>0;
 end if;
 if (p-keys)<>'{}'::jsonb then raise exception 'Unexpected submission fields' using errcode='22023'; end if;
 select exists(select from assignments other join tasks ot on ot.id=other.task_id
   where other.id<>a.id and ot.project_id=t.project_id and ot.module=t.module and other.payload=p) into duplicate;
 return jsonb_build_object('schema','1.0','format_valid',true,'duplicate',duplicate,
   'requires_expert',agreement_issue or duplicate or coalesce((code_evidence->'similarity'->>'review_suggested')::boolean,false) or (t.module='shield' and p->>'severity'='critical')) ||
   case when code_evidence is null then '{}'::jsonb else jsonb_build_object('coding',code_evidence) end ||
   case when agreement is null then '{}'::jsonb else jsonb_build_object('box_agreement',agreement) end;
end $$;
revoke all on all functions in schema xum_advanced from public,anon,authenticated;
commit;
