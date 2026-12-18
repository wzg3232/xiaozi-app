#!/usr/bin/env node
// Grant or revoke the management-console flag on an existing Xiaozi account.
// Usage: node scripts/make-admin.mjs <username> [--revoke]
//        DB_PATH=/path/to/ichat.sqlite node scripts/make-admin.mjs <username>
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const args=process.argv.slice(2);
const revoke=args.includes('--revoke');
const username=args.find(arg=>!arg.startsWith('--'))?.trim().toLowerCase();
if(!username||args.some(arg=>arg.startsWith('--')&&arg!=='--revoke')){
  console.error('用法: node scripts/make-admin.mjs <username> [--revoke]');
  process.exit(2);
}
const root=resolve(import.meta.dirname,'..');
const dbPath=resolve(process.env.DB_PATH||resolve(root,'data/ichat.sqlite'));
if(!existsSync(dbPath)){
  console.error(`数据库不存在: ${dbPath}`);
  console.error('请先运行一次新版本服务完成初始化，再执行本脚本（或在服务停止时执行）。');
  process.exit(1);
}
const db=new DatabaseSync(dbPath);
db.exec('PRAGMA busy_timeout=5000;');
try{
  let user;
  try{
    user=db.prepare('SELECT id,username,display_name,is_admin FROM users WHERE username=?').get(username);
  }catch(error){
    throw new Error('数据库里没有管理员字段，请先启动一次新版本服务完成升级');
  }
  if(!user){
    console.error(`没有找到账号: ${username}`);
    process.exitCode=1;
  }else{
    db.prepare('UPDATE users SET is_admin=? WHERE id=?').run(revoke?0:1,user.id);
    console.log(`${revoke?'已取消管理员权限':'已设为管理员'}: ${user.username} (${user.display_name})`);
    console.log(`登录入口: /admin`);
  }
}catch(error){
  console.error(error.message);
  process.exitCode=1;
}finally{
  db.close();
}
