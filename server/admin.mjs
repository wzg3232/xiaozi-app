// In-app session-authenticated management console API.
// It never returns password hashes, salts, session tokens or raw phone numbers.
const CONSOLE_PREFIX='/api/admin';
const MAX_KEYWORD=80;

const CONVERSATION_SELECT=`SELECT c.id,c.kind,c.title,c.archived,c.created_at,c.owner_id,
  (SELECT count(*) FROM members m WHERE m.conversation_id=c.id) AS member_count,
  (SELECT count(*) FROM messages x WHERE x.conversation_id=c.id) AS message_count,
  (SELECT max(x.created_at) FROM messages x WHERE x.conversation_id=c.id) AS last_message_at,
  (SELECT x.body FROM messages x WHERE x.conversation_id=c.id ORDER BY x.seq DESC LIMIT 1) AS last_message_body,
  (SELECT x.kind FROM messages x WHERE x.conversation_id=c.id ORDER BY x.seq DESC LIMIT 1) AS last_message_kind,
  (SELECT group_concat(CASE WHEN u.display_name<>'' THEN u.display_name ELSE u.username END,'、')
     FROM members mm JOIN users u ON u.id=mm.user_id
     WHERE mm.conversation_id=c.id AND c.kind='direct') AS participant_names
  FROM conversations c`;

function maskPhone(value){
  if(!value)return null;
  const text=String(value);
  if(text.length<=4)return '****';
  if(text.length<=7)return text.slice(0,2)+'****';
  return text.slice(0,3)+'****'+text.slice(-4);
}

function likePattern(keyword){
  return '%'+keyword.replace(/[\\%_]/g,'\\$&')+'%';
}

function paging(url){
  const page=Math.max(1,Math.min(1000000,Number.parseInt(url.searchParams.get('page')||'1',10)||1));
  const size=Math.max(1,Math.min(100,Number.parseInt(url.searchParams.get('size')||'20',10)||20));
  return {page,size};
}

function localDayStartISO(now=new Date()){
  return new Date(now.getFullYear(),now.getMonth(),now.getDate()).toISOString();
}

function bearerToken(req){
  const authorization=String(req.headers.authorization||'');
  return authorization.startsWith('Bearer ')?authorization.slice(7):'';
}

function preview(value){
  if(value===null||value===undefined)return null;
  const text=String(value).replace(/\s+/g,' ').trim();
  const chars=Array.from(text);
  return chars.length>80?chars.slice(0,80).join('')+'…':text;
}

export function createAdmin({db,json,fail,nowISO,transaction,requireSession,disconnectUser,rateLimit,withdrawMessage,announcements,body,push,broadcastAnnouncement}){
  const currentTime=typeof nowISO==='function'?nowISO:()=>new Date().toISOString();
  const runTransaction=typeof transaction==='function'?transaction:fn=>fn();
  const disconnect=typeof disconnectUser==='function'?disconnectUser:()=>{};
  const limit=typeof rateLimit==='function'?rateLimit:()=>{};

  function notifyAnnouncementPublished(announcement){
    if(typeof broadcastAnnouncement==='function')broadcastAnnouncement(announcement);
    if(!push?.notifyAnnouncement)return;
    Promise.resolve().then(()=>push.notifyAnnouncement(announcement)).catch(error=>console.error('[announcement] push delivery failed:',error?.message||error));
  }

  function overview(){
    const now=currentTime();
    const today=localDayStartISO(new Date(now));
    const activeSessions=db.prepare('SELECT count(*) AS n FROM sessions WHERE expires_at>?').get(Date.now()).n;
    const todayUsers=db.prepare('SELECT count(*) AS n FROM users WHERE created_at>=?').get(today).n;
    const todayMessages=db.prepare('SELECT count(*) AS n FROM messages WHERE created_at>=?').get(today).n;
    const count=sql=>db.prepare(sql).get().n;
    return {
      generatedAt:now,
      userCount:count('SELECT count(*) AS n FROM users'),
      todayNewUsers:todayUsers,
      activeSessionCount:activeSessions,
      disabledUserCount:count('SELECT count(*) AS n FROM users WHERE disabled_at IS NOT NULL'),
      adminCount:count('SELECT count(*) AS n FROM users WHERE is_admin=1'),
      conversationCount:count('SELECT count(*) AS n FROM conversations WHERE archived=0'),
      groupConversationCount:count("SELECT count(*) AS n FROM conversations WHERE archived=0 AND kind='group'"),
      messageCount:count('SELECT count(*) AS n FROM messages'),
      todayNewMessages:todayMessages,
      aiConversationCount:count('SELECT count(*) AS n FROM ai_conversations'),
      aiMessageCount:count('SELECT count(*) AS n FROM ai_messages'),
      workflowCount:count('SELECT count(*) AS n FROM workflow_requests'),
      pendingWorkflowCount:count("SELECT count(*) AS n FROM workflow_requests WHERE status='pending'")
    };
  }

  function userItem(row){
    return {
      id:row.id,
      username:row.username,
      displayName:row.display_name,
      phoneMasked:maskPhone(row.phone),
      about:row.about||'',
      createdAt:row.created_at,
      lastSeenAt:row.last_seen_at||null,
      activeSessionCount:Number(row.active_session_count||0),
      isAdmin:Boolean(row.is_admin),
      disabled:Boolean(row.disabled_at),
      disabledAt:row.disabled_at||null
    };
  }

  function userDetail(row){
    const id=row.id;
    const one=sql=>db.prepare(sql).get(id).n;
    return {
      ...userItem(row),
      sessionCount:Number(row.session_count||0),
      friendCount:db.prepare('SELECT count(*) AS n FROM friendships WHERE user_a=? OR user_b=?').get(id,id).n,
      conversationCount:Number(row.conversation_count||0),
      messageCount:one('SELECT count(*) AS n FROM messages WHERE sender_id=?'),
      aiConversationCount:one('SELECT count(*) AS n FROM ai_conversations WHERE user_id=?'),
      aiMessageCount:db.prepare('SELECT count(*) AS n FROM ai_messages m JOIN ai_conversations c ON c.id=m.conversation_id WHERE c.user_id=?').get(id).n,
      workflowCount:one('SELECT count(*) AS n FROM workflow_requests WHERE owner_id=?')
    };
  }

  function listUsers(url){
    const keyword=String(url.searchParams.get('keyword')||'').trim();
    if(keyword.length>MAX_KEYWORD)throw fail(400,`关键词不能超过 ${MAX_KEYWORD} 个字`);
    const {page,size}=paging(url);
    const pattern=likePattern(keyword);
    const where=keyword
      ?"WHERE u.username LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\' OR coalesce(u.phone,'') LIKE ? ESCAPE '\\'"
      :'';
    const args=keyword?[pattern,pattern,pattern]:[];
    const total=db.prepare(`SELECT count(*) AS n FROM users u ${where}`).get(...args).n;
    const rows=db.prepare(`SELECT u.id,u.username,u.display_name,u.phone,u.about,u.created_at,u.is_admin,u.disabled_at,
      (SELECT count(*) FROM sessions s WHERE s.user_id=u.id AND s.expires_at>?) AS active_session_count,
      (SELECT max(s.last_seen_at) FROM sessions s WHERE s.user_id=u.id) AS last_seen_at
      FROM users u ${where} ORDER BY u.created_at DESC, u.id DESC LIMIT ? OFFSET ?`).all(Date.now(),...args,size,(page-1)*size);
    return {items:rows.map(userItem),total,page,size};
  }

  function getUserDetail(id){
    const row=db.prepare(`SELECT u.id,u.username,u.display_name,u.phone,u.about,u.created_at,u.is_admin,u.disabled_at,
      (SELECT count(*) FROM sessions s WHERE s.user_id=u.id) AS session_count,
      (SELECT count(*) FROM sessions s WHERE s.user_id=u.id AND s.expires_at>?) AS active_session_count,
      (SELECT max(s.last_seen_at) FROM sessions s WHERE s.user_id=u.id) AS last_seen_at,
      (SELECT count(DISTINCT m.conversation_id) FROM members m JOIN conversations c ON c.id=m.conversation_id WHERE m.user_id=u.id AND c.archived=0) AS conversation_count
      FROM users u WHERE u.id=?`).get(Date.now(),id);
    return row?userDetail(row):null;
  }

  function conversationItem(row){
    const archived=Boolean(row.archived);
    const label=row.kind==='group'?(row.title||'未命名群聊'):(row.participant_names||'私聊');
    return {
      id:row.id,
      kind:row.kind,
      label,
      title:row.title||'',
      archived,
      ownerId:row.owner_id||null,
      createdAt:row.created_at,
      memberCount:Number(row.member_count||0),
      messageCount:Number(row.message_count||0),
      lastMessageAt:row.last_message_at||null,
      lastMessagePreview:preview(row.last_message_body),
      lastMessageKind:row.last_message_kind||null
    };
  }

  function listConversations(url){
    const keyword=String(url.searchParams.get('keyword')||'').trim();
    if(keyword.length>MAX_KEYWORD)throw fail(400,`关键词不能超过 ${MAX_KEYWORD} 个字`);
    const kind=String(url.searchParams.get('kind')||'').trim();
    if(kind&&!['direct','group'].includes(kind))throw fail(400,'会话类型不正确');
    const {page,size}=paging(url);
    const clauses=[],args=[];
    if(kind){clauses.push('c.kind=?');args.push(kind);}
    if(keyword){
      const pattern=likePattern(keyword);
      clauses.push(`(c.title LIKE ? ESCAPE '\\' OR c.id LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM members sm JOIN users su ON su.id=sm.user_id
          WHERE sm.conversation_id=c.id
            AND (su.username LIKE ? ESCAPE '\\' OR su.display_name LIKE ? ESCAPE '\\')))`);
      args.push(pattern,pattern,pattern,pattern);
    }
    const where=clauses.length?'WHERE '+clauses.join(' AND '):'';
    const total=db.prepare(`SELECT count(*) AS n FROM conversations c ${where}`).get(...args).n;
    const rows=db.prepare(`${CONVERSATION_SELECT} ${where}
      ORDER BY coalesce((SELECT max(x.created_at) FROM messages x WHERE x.conversation_id=c.id),c.created_at) DESC,c.id DESC
      LIMIT ? OFFSET ?`).all(...args,size,(page-1)*size);
    return {items:rows.map(conversationItem),total,page,size};
  }

  function getConversationDetail(id){
    const row=db.prepare(`${CONVERSATION_SELECT} WHERE c.id=?`).get(id);
    if(!row)return null;
    const members=db.prepare(`SELECT u.id,u.username,u.display_name,u.is_admin,u.disabled_at,m.role,m.group_alias
      FROM members m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=?
      ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,u.display_name,u.id`).all(id)
      .map(member=>({
        id:member.id,
        username:member.username,
        displayName:member.display_name,
        role:member.role,
        groupAlias:member.group_alias||'',
        isAdmin:Boolean(member.is_admin),
        disabled:Boolean(member.disabled_at)
      }));
    return {conversation:conversationItem(row),members};
  }

  function listConversationMessages(url,id){
    if(!db.prepare('SELECT 1 FROM conversations WHERE id=?').get(id))throw fail(404,'会话不存在');
    const {page,size}=paging(url);
    const total=db.prepare('SELECT count(*) AS n FROM messages WHERE conversation_id=?').get(id).n;
    const rows=db.prepare(`SELECT x.id,x.seq,x.sender_id,x.kind,x.body,x.created_at,x.withdrawn_at,u.username,u.display_name
      FROM messages x LEFT JOIN users u ON u.id=x.sender_id
      WHERE x.conversation_id=? ORDER BY x.seq DESC LIMIT ? OFFSET ?`).all(id,size,(page-1)*size);
    return {
      items:rows.map(row=>({
        id:row.id,
        seq:row.seq,
        sender:{
          id:row.sender_id,
          username:row.username||'',
          displayName:row.display_name||row.username||'用户'
        },
        kind:row.kind,
        body:row.body,
        createdAt:row.created_at,
        withdrawnAt:row.withdrawn_at||null
      })),
      total,
      page,
      size
    };
  }

  function requireAdminSession(req){
    const user=requireSession(bearerToken(req));
    if(!Number(user.is_admin))throw fail(403,'需要管理员权限');
    return user;
  }

  function setUserDisabled(actor,id,disabled){
    const target=db.prepare('SELECT id,username,is_admin,disabled_at FROM users WHERE id=?').get(id);
    if(!target)throw fail(404,'用户不存在');
    if(disabled&&target.id===actor.id)throw fail(400,'不能禁用自己');
    const now=currentTime();
    if(disabled){
      runTransaction(()=>{
        db.prepare('UPDATE users SET disabled_at=? WHERE id=?').run(now,id);
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
      });
      disconnect(id,1008,'Account disabled');
    }else{
      db.prepare('UPDATE users SET disabled_at=NULL WHERE id=?').run(id);
    }
    return {ok:true,disabled};
  }

  function logoutUser(actor,id){
    const target=db.prepare('SELECT id FROM users WHERE id=?').get(id);
    if(!target)throw fail(404,'用户不存在');
    if(target.id===actor.id)throw fail(400,'不能强制下线自己');
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
    disconnect(id,1000,'Signed out by admin');
    return {ok:true};
  }

  async function handle(req,res,url){
    const route=url.pathname;
    if(route!==CONSOLE_PREFIX&&!route.startsWith(CONSOLE_PREFIX+'/'))return false;
    const actor=requireAdminSession(req);
    if(req.method!=='GET')limit(req,'admin-write',120,60000,actor.id);

    const announcementWithdraw=route.match(/^\/api\/admin\/announcements\/([a-zA-Z0-9-]{1,80})\/withdraw$/);
    if(announcementWithdraw){
      if(req.method!=='POST'){res.setHeader('Allow','POST');throw fail(405,'公告撤回接口仅支持 POST');}
      json(res,200,{ok:true,announcement:announcements.withdraw(announcementWithdraw[1])});return true;
    }
    const announcementItem=route.match(/^\/api\/admin\/announcements\/([a-zA-Z0-9-]{1,80})$/);
    if(announcementItem){
      if(req.method!=='PUT'){res.setHeader('Allow','PUT');throw fail(405,'公告编辑接口仅支持 PUT');}
      const input=await body(req);
      json(res,200,{announcement:announcements.update({id:announcementItem[1],title:input.title,body:input.body})});return true;
    }
    if(route===CONSOLE_PREFIX+'/announcements'){
      if(req.method==='GET'){json(res,200,{announcements:announcements.listForAdmin()});return true;}
      if(req.method==='POST'){
        const input=await body(req);
        const announcement=announcements.publish({title:input.title,body:input.body,publisherId:actor.id});
        notifyAnnouncementPublished(announcement);
        json(res,200,{announcement});return true;
      }
      res.setHeader('Allow','GET, POST');throw fail(405,'企业公告列表接口不支持这个请求方法');
    }
    // Compatibility aliases for the first single-announcement admin API and cached pages.
    if(route===CONSOLE_PREFIX+'/announcement'){
      if(req.method==='GET'){json(res,200,{announcement:announcements.currentForAdmin()});return true;}
      if(req.method==='POST'){
        const input=await body(req);
        const announcement=announcements.publish({title:input.title,body:input.body,publisherId:actor.id});
        notifyAnnouncementPublished(announcement);
        json(res,200,{announcement});return true;
      }
      if(req.method==='DELETE'){json(res,200,{ok:true,announcement:announcements.withdrawCurrent()});return true;}
      res.setHeader('Allow','GET, POST, DELETE');throw fail(405,'企业公告接口不支持这个请求方法');
    }
    if(route===CONSOLE_PREFIX+'/me'){
      if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'管理接口不支持这个请求方法');}
      json(res,200,{admin:{id:actor.id,username:actor.username,displayName:actor.display_name}});return true;
    }
    if(route===CONSOLE_PREFIX+'/overview'){
      if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'管理接口不支持这个请求方法');}
      json(res,200,overview());return true;
    }
    if(route===CONSOLE_PREFIX+'/users'){
      if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'用户接口仅支持 GET');}
      json(res,200,listUsers(url));return true;
    }
    const userAction=route.match(/^\/api\/admin\/users\/([a-zA-Z0-9-]{1,80})\/(disable|enable|logout)$/);
    if(userAction){
      if(req.method!=='POST'){res.setHeader('Allow','POST');throw fail(405,'该接口仅支持 POST');}
      const [,id,action]=userAction;
      if(action==='disable')json(res,200,setUserDisabled(actor,id,true));
      else if(action==='enable')json(res,200,setUserDisabled(actor,id,false));
      else json(res,200,logoutUser(actor,id));
      return true;
    }
    const userDetail=route.match(/^\/api\/admin\/users\/([a-zA-Z0-9-]{1,80})$/);
    if(userDetail){
      if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'用户接口仅支持 GET');}
      const user=getUserDetail(userDetail[1]);
      if(!user)throw fail(404,'用户不存在');
      json(res,200,user);return true;
    }
    if(route===CONSOLE_PREFIX+'/conversations'){
      if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'会话接口仅支持 GET');}
      json(res,200,listConversations(url));return true;
    }
    const messages=route.match(/^\/api\/admin\/conversations\/([a-zA-Z0-9-]{1,80})\/messages$/);
    if(messages){
      if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'消息接口仅支持 GET');}
      json(res,200,listConversationMessages(url,messages[1]));return true;
    }
    const conversation=route.match(/^\/api\/admin\/conversations\/([a-zA-Z0-9-]{1,80})$/);
    if(conversation){
      if(req.method!=='GET'){res.setHeader('Allow','GET');throw fail(405,'会话接口仅支持 GET');}
      const detail=getConversationDetail(conversation[1]);
      if(!detail)throw fail(404,'会话不存在');
      json(res,200,detail);return true;
    }
    const messageWithdraw=route.match(/^\/api\/admin\/messages\/([a-zA-Z0-9-]{1,80})\/withdraw$/);
    if(messageWithdraw){
      if(req.method!=='POST'){res.setHeader('Allow','POST');throw fail(405,'消息撤回接口仅支持 POST');}
      if(typeof withdrawMessage!=='function')throw fail(503,'消息撤回功能未启用');
      withdrawMessage(messageWithdraw[1]);
      json(res,200,{ok:true});return true;
    }
    throw fail(404,'管理接口不存在');
  }

  return {handle};
}
