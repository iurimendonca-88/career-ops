export async function connectCloud(){
 const response=await fetch('/api/config',{cache:'no-store'});
 if(!response.ok) throw Error('Configuração indisponível');
 const {url,key}=await response.json();
 const {createClient}=await import('https://esm.sh/@supabase/supabase-js@2.49.4');
 const db=createClient(url,key);
 return {
  async login(email){const {error}=await db.auth.signInWithOtp({email,options:{emailRedirectTo:location.origin}});if(error)throw error;},
  async logout(){const {error}=await db.auth.signOut();if(error)throw error;},
  async user(){const {data,error}=await db.auth.getUser();if(error)throw error;return data.user;},
  async list(){const {data,error}=await db.from('career_br_jobs').select('url,company,role,details');if(error)throw error;return data.map(({details,...j})=>({...details,...j}));},
  async save(jobs){const user=(await db.auth.getUser()).data.user;if(!user)throw Error('Login necessário');const rows=jobs.map(({url,company,role,...details})=>({user_id:user.id,url,company,role,details,updated_at:new Date().toISOString()}));if(!rows.length)return;const {error}=await db.from('career_br_jobs').upsert(rows,{onConflict:'user_id,url'});if(error)throw error;},
  async remove(url){const {error}=await db.from('career_br_jobs').delete().eq('url',url);if(error)throw error;}
 };
}
