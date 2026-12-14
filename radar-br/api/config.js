module.exports = function(req,res) {
 res.setHeader('Cache-Control','no-store');
 if(req.method !== 'GET') return res.status(405).json({error:'Method not allowed'});
 const url=process.env.SUPABASE_URL;
 const key=process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
 if(!url || !key) return res.status(503).json({error:'Supabase not configured'});
 return res.status(200).json({url,key});
};
