import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// One local server belongs to one member. Never accept identity from a URL,
// request body, board import, project ID or browser preferences.
export function boardStorage(base,env=process.env,home=homedir()){
  const member=env.BOARD_MEMBER_ID;
  if(member!==undefined&&(!member.trim()||member.trim()!==member||member.length>256))
    throw Error('BOARD_MEMBER_ID 必须是稳定的非空成员标识。');
  const personal=join(base,'画布资料');
  const team=join(home,'Library','Application Support','Snapin Canvas');
  const owner=member?hash(['member-v1',member]):null;
  const scoped=path=>owner?join(path,'.members',owner):path;
  const projectDir=scoped(env.BOARD_PROJECT_DIR||join(owner?team:personal,'工程'));
  const uploads=scoped(env.BOARD_UPLOAD_DIR||join(owner?team:personal,'上传图片'));
  const coachDir=env.BOARD_COACH_DIR?scoped(env.BOARD_COACH_DIR):
    owner||env.BOARD_PROJECT_DIR?join(projectDir,'.coach'):join(personal,'创作洞察');
  // Do not expose member IDs, usernames or paths to the browser.
  const storageScope=hash(['board-v1',resolve(projectDir),resolve(coachDir),resolve(uploads),owner]);
  // Only a legacy desktop install owns the pre-profile browser preferences.
  const legacyPreferences=!owner&&!env.BOARD_PROJECT_DIR&&!env.BOARD_COACH_DIR&&!env.BOARD_UPLOAD_DIR;
  return {projectDir,uploads,coachDir,storageScope,memberMode:!!owner,legacyPreferences};
}
