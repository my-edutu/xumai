-- Run after the Advanced Intelligence schema and quality migrations on a disposable DB.
\set ON_ERROR_STOP on
begin;
set local search_path = xum_advanced, pg_catalog;
do $$
declare t tasks; a assignments; payload jsonb; checks jsonb; boxes jsonb;
begin
  t.module:='studio';
  t.config:='{"asset_id":"road","classes":["car","bus"],"image_width":100,"image_height":100}';
  boxes:='[{"x":0,"y":0,"width":10,"height":10,"class":"car","track_id":"r","frame":0},
           {"x":1,"y":1,"width":10,"height":10,"class":"car","track_id":"r","frame":1}]';
  t.rules:=jsonb_build_object('reference_boxes',boxes);
  perform check_task(t);
  payload:='{"asset_id":"road","image_width":100,"image_height":100,"annotations":[
    {"object_id":"one","type":"tracking_box","class":"car","frame":0,"x":0,"y":0,"width":10,"height":10},
    {"object_id":"one","type":"tracking_box","class":"car","frame":1,"x":2,"y":1,"width":10,"height":10}]}';
  checks:=checked_payload(t,a,payload);
  if checks->'box_agreement'->>'mean_matched_iou'<>'0.9091' or (checks->>'requires_expert')::boolean then
    raise exception 'Expected consistent tracks and 0.9091 mean IoU, got %', checks; end if;
  checks:=checked_payload(t,a,jsonb_set(jsonb_set(payload,'{annotations,1,object_id}','"two"'),'{annotations,1,class}','"bus"'));
  if not (checks->'box_agreement' @> '{"class_mismatches":1,"track_mismatches":1}') or checks->>'requires_expert'<>'true' then
    raise exception 'Expected expert review for a label and track disagreement'; end if;
  checks:=checked_payload(t,a,jsonb_set(payload,'{annotations,1,frame}','2'));
  if not (checks->'box_agreement' @> '{"missing":1,"extra":1}') then raise exception 'Compared different frames'; end if;
  begin
    perform checked_payload(t,a,jsonb_set(payload,'{image_height}','200'));
    raise exception 'Accepted altered source dimensions';
  exception when invalid_parameter_value then null; end;
  if not studio_mask_valid('[0,300,9700]',10000) or studio_mask_valid('[0,300]',10000)
    or studio_mask_valid('[10,0,9990]',10000) then raise exception 'Mask coverage validation failed'; end if;
  if studio_box_agreement(boxes || boxes,'[]',0.5)->>'missing'<>'4' then raise exception 'Expected missing labels'; end if;
end $$;
rollback;
