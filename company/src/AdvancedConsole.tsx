import { useEffect, useRef, useState } from 'react';
import { mountAdvancedConsole } from '../../shared/advancedConsole';
import { workspaceRequest } from '../../shared/advancedClient';
import { supabase } from './utils/supabase';

export default function AdvancedConsole({admin=false}: {admin?:boolean}) {
  const host=useRef<HTMLDivElement>(null);
  const [identity,setIdentity]=useState<string|null>(null);
  const [message,setMessage]=useState('');

  useEffect(()=>{
    let alive=true;
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{if(alive)setIdentity(session?.user.id??null);});
    return ()=>{alive=false;subscription.unsubscribe();};
  },[]);
  const active=identity;
  useEffect(()=>{
    if(!host.current||!active)return;
    return mountAdvancedConsole(host.current,admin,async(action,data={})=>{
      const token=(await supabase.auth.getSession()).data.session?.access_token;
      if(!token)throw new Error('Sign in to access this workspace.');
      const url=import.meta.env.VITE_SUPABASE_URL, key=import.meta.env.VITE_SUPABASE_ANON_KEY;
      if(!url||!key)throw new Error('Configure the Supabase URL and public key.');
      return workspaceRequest(url,key,token,admin,action,data);
    });
  },[active,admin]);
  if(!active)return <form className="glass-card p-6 space-y-4" onSubmit={async e=>{e.preventDefault();const form=new FormData(e.currentTarget);
    const {error}=await supabase.auth.signInWithPassword({email:String(form.get('email')),password:String(form.get('password'))});setMessage(error?.message??'Signed in');}}>
    <h1>Sign in to Advanced Intelligence</h1><label>Email <input name="email" type="email" autoComplete="username" required /></label>
    <label>Password <input name="password" type="password" autoComplete="current-password" required /></label><button>Sign in</button><output>{message}</output></form>;
  return <div ref={host}/>;
}
