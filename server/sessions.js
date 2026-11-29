'use strict';
const {randomBytes,timingSafeEqual}=require('node:crypto');
const {hash,passwordHash,validPassword,newOperator,resolveToken}=require('./access');
const {fail}=require('./validation');
const ROOT='local-administrator';
const publicOperator=o=>({kind:'operator',id:o.id,name:o.name,organization:o.organization,role:o.role,verified:o.verified,disabled:o.disabled});
function cookie(req,name) {return req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith(`${name}=`))?.slice(name.length+1);}
function installSessions(app,pool,config) {
    const attempts=new Map();
    function limited(req,max=10) {
        const now=Date.now();for(const [key,item] of attempts) if(item.until<now) attempts.delete(key);
        const key=req.socket.remoteAddress;const item=attempts.get(key)||{count:0,until:now+15*60000};
        if(item.count>=max) throw fail('Too many attempts; try again later.',429);
        item.count++;attempts.set(key,item);return key;
    }
    app.post('/api/session',async(req,res)=>{
        const rateKey=limited(req);let operator;
        if(!req.body?.email) {
            const supplied=hash(String(req.body?.password || ''));const expected=hash(config.operatorPassword || '');
            if(!config.operatorPassword||!timingSafeEqual(Buffer.from(supplied),Buffer.from(expected))) throw fail('Incorrect setup password.',401);
            const encoded=passwordHash(config.operatorPassword);
            operator=(await pool.query(`INSERT INTO operators(id,name,email,organization,role,password_hash,verified) VALUES($1,'Project administrator','local@bimasathi.invalid','BimaSathi project','admin',$2,true)
                ON CONFLICT(id) DO UPDATE SET password_hash=EXCLUDED.password_hash RETURNING *`,[ROOT,encoded])).rows[0];
        } else {
            operator=(await pool.query('SELECT * FROM operators WHERE email=$1',[String(req.body.email).trim().toLowerCase()])).rows[0];
            if(!operator || !validPassword(req.body.password,operator.password_hash)) throw fail('Incorrect email or password.',401);
            if(!operator.verified||operator.disabled) throw fail('Your project administrator must verify this operator account.',403);
        }
        attempts.delete(rateKey);
        const token=randomBytes(32).toString('hex');
        await pool.query("INSERT INTO operator_sessions(token_hash,operator_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",[hash(token),operator.id]);
        res.cookie('bms_session',token,{httpOnly:true,sameSite:'strict',secure:config.secureCookies,maxAge:8*3600000,path:'/'});
        res.json({ok:true,actor:publicOperator(operator)});
    });
    app.post('/api/operator-request',async(req,res)=>{
        limited(req,4);
        const id=await newOperator(pool,{...req.body,role:'operator',verified:false});
        res.status(201).json({id,message:'Account requested. Project administrator verification is required before access.'});
    });
    app.post('/api/portal/session',async(req,res)=>{
        limited(req,20);const record=await resolveToken(pool,req.body?.token,'portal');
        const [kind,id]=record.principal.split(':');
        if(kind!=='farmer') throw fail('Use your operator sign-in.',403);
        res.cookie('bms_farmer',req.body.token,{httpOnly:true,sameSite:'strict',secure:config.secureCookies,maxAge:3600000,path:'/'});
        res.json({ok:true,caseId:record.case_id});
    });
    app.use('/api',async(req,res,next)=>{
        const requested=req.get('x-bimasathi-actor') || req.query.actor;
        const token=cookie(req,'bms_session');
        if(requested!=='farmer' && token && /^[a-f0-9]{64}$/.test(token)) {
            const found=await pool.query(`SELECT o.* FROM operator_sessions s JOIN operators o ON o.id=s.operator_id WHERE s.token_hash=$1 AND s.expires_at>now()`,[hash(token)]);
            if(found.rowCount && found.rows[0].verified && !found.rows[0].disabled) {req.actor=publicOperator(found.rows[0]);return next();}
        }
        const farmer=cookie(req,'bms_farmer');
        if(requested!=='operator' && farmer) {
            try {const record=await resolveToken(pool,farmer,'portal');const [kind,id]=record.principal.split(':');if(kind==='farmer'){req.actor={kind,id};return next();}}
            catch { /* No access through expired/revoked private links. */ }
        }
        res.status(401).json({error:'Sign in to setup first.'});
    });
    app.get('/api/me',async(req,res)=>res.json({actor:req.actor,integrations:{wispr:false,...require('./speech').capabilities(config),officialSubmission:false,weatherFeed:false,satelliteFeed:false},businessNumber:config.businessNumber}));
    app.post('/api/logout',async(req,res)=>{
        const token=cookie(req,'bms_session');if(token) await pool.query('DELETE FROM operator_sessions WHERE token_hash=$1',[hash(token)]);
        const farmer=cookie(req,'bms_farmer');if(farmer) await pool.query('UPDATE access_tokens SET revoked_at=now() WHERE token_hash=$1',[hash(farmer)]);
        res.clearCookie('bms_session',{path:'/'});res.clearCookie('bms_farmer',{path:'/'});res.json({ok:true});
    });
}
module.exports={installSessions,cookie};
