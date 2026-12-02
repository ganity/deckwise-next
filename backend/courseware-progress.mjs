import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';

export function progressHash(input) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function isRunning(row) {
  if (!row.token || row.expires <= Date.now()) return false;
  try { process.kill(row.pid, 0); }
  catch (error) { if (error.code === 'ESRCH') return false; }
  return true;
}

// The page lease outlasts the narration batch deadline. A dead worker releases it immediately.
const leaseMs = 16 * 60_000;

export class CoursewareProgress {
  stages = new Map();

  beginStage(session,pageNumber,label) {
    const key=Symbol();
    this.stages.set(key,{session,pageNumber,label,startedAt:Date.now()});
    return ()=>this.stages.delete(key);
  }

  activeStages(session) {
    return [...this.stages.values()].filter(row=>row.session===session)
      .map(({pageNumber,label,startedAt})=>({pageNumber,label,elapsedSeconds:Math.floor((Date.now()-startedAt)/1000)}));
  }

  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS courseware_page_work (
        scope TEXT NOT NULL, session TEXT NOT NULL, project TEXT NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL,
        version TEXT NOT NULL, source TEXT NOT NULL, page_number INTEGER, draft TEXT, draft_hash TEXT,
        state TEXT NOT NULL, error TEXT, attempts INTEGER NOT NULL DEFAULT 0, turn TEXT,
        token TEXT, pid INTEGER, expires INTEGER, retry_at INTEGER,
        PRIMARY KEY(scope,project,page,kind));
      CREATE TABLE IF NOT EXISTS courseware_review_cache (
        scope TEXT NOT NULL, project TEXT NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL, version TEXT NOT NULL,
        result TEXT NOT NULL, PRIMARY KEY(scope,project,page,kind));
      CREATE TABLE IF NOT EXISTS courseware_voice_request (
        session TEXT NOT NULL, project TEXT NOT NULL, page TEXT NOT NULL, action_id TEXT NOT NULL,
        request TEXT NOT NULL, PRIMARY KEY(session,project,page,action_id));
      CREATE TABLE IF NOT EXISTS courseware_edit_receipt (
        session TEXT NOT NULL, operation TEXT NOT NULL, request TEXT NOT NULL, actions_hash TEXT NOT NULL, result TEXT,
        PRIMARY KEY(session,operation));
      CREATE TABLE IF NOT EXISTS courseware_visual_observation (
        scope TEXT NOT NULL, project TEXT NOT NULL, page TEXT NOT NULL, batch INTEGER NOT NULL,
        version TEXT NOT NULL, observation TEXT NOT NULL, PRIMARY KEY(scope,project,page,batch))`);
  }

  editJournal(session, operation) {
    const read = key => {
      const row=this.db.prepare('SELECT request,actions_hash,result FROM courseware_edit_receipt WHERE session=? AND operation=?').get(session,operation);
      if (row && row.request !== key) throw Error('该操作编号已用于其他修改');
      return row && {actionsHash:row.actions_hash,result:row.result && JSON.parse(row.result)};
    };
    return {read, prepare:(key,hash,previousHash)=>{
      this.db.prepare('INSERT INTO courseware_edit_receipt(session,operation,request,actions_hash) VALUES(?,?,?,?) ON CONFLICT(session,operation) DO NOTHING').run(session,operation,key,hash);
      if (previousHash && previousHash !== hash) this.db.prepare('UPDATE courseware_edit_receipt SET actions_hash=? WHERE session=? AND operation=? AND request=? AND actions_hash=? AND result IS NULL')
        .run(hash,session,operation,key,previousHash);
      if (read(key).actionsHash !== hash) throw Error('上次保存结果待核对，请重新读取课件');
    },finish:(key,result)=>{
      this.db.prepare('UPDATE courseware_edit_receipt SET result=? WHERE session=? AND operation=? AND request=?').run(JSON.stringify(result),session,operation,key);
    }};
  }

  commitReview(write) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result=write();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  readReviewed(scope, project, page, kind, version) {
    return this.db.prepare('SELECT result FROM courseware_review_cache WHERE scope=? AND project=? AND page=? AND kind=? AND version=?')
      .get(scope, project, page, kind, version)?.result;
  }

  saveReviewed(scope, project, page, kind, version, result) {
    this.db.prepare('INSERT OR REPLACE INTO courseware_review_cache(scope,project,page,kind,version,result) VALUES(?,?,?,?,?,?)')
      .run(scope, project, page, kind, version, result);
  }

  saveVoiceRequests(session, project, page, actionIds, words, tts) {
    if (actionIds.length !== words.length || words.some(text=>typeof text !== 'string' || !text.trim()))
      throw Error('配音片段与已保存的讲稿不匹配');
    const insert=this.db.prepare('INSERT OR REPLACE INTO courseware_voice_request(session,project,page,action_id,request) VALUES(?,?,?,?,?)');
    this.commitReview(()=>{
      actionIds.forEach((id,index)=>insert.run(session,project,page,id,JSON.stringify({text:words[index],tts})));
    });
  }

  requestedVoice(session, project, page, actionId) {
    const row=this.db.prepare('SELECT request FROM courseware_voice_request WHERE session=? AND project=? AND page=? AND action_id=?')
      .get(session,project,page,actionId);
    const request=row?.request ?? this.readReviewed(session,project,page,'requested-voice',actionId);
    return request && JSON.parse(request);
  }

  readObservation(scope, project, page, batch, version) {
    return this.db.prepare(`SELECT observation FROM courseware_visual_observation
      WHERE scope=? AND project=? AND page=? AND batch=? AND version=?`).get(scope, project, page, batch, version)?.observation;
  }

  saveObservation(scope, project, page, batch, version, observation) {
    this.db.prepare(`INSERT OR REPLACE INTO courseware_visual_observation(scope,project,page,batch,version,observation)
      VALUES (?,?,?,?,?,?)`).run(scope, project, page, batch, version, observation);
  }

  list(session, document = null) {
    const rows = this.db.prepare(`SELECT project,page,page_number AS pageNumber,kind,version,source,state,
      error,attempts,draft_hash AS draftHash,retry_at AS retryAt,token,pid,expires FROM courseware_page_work
      WHERE scope=? OR scope=? ORDER BY page_number,page`).all(session, document);
    return rows.map(row => {
      const {token, pid, expires, ...progress} = row;
      if (token && !isRunning(row)) {
        progress.state = 'paused';
        progress.error = '上次执行已中断，可从已保存的数据继续';
      }
      return progress;
    });
  }

  claim({session, document, project, page, pageNumber = null, kind, version, source, turn}) {
    const db = this.db;
    const key = [document ?? session, project, page, kind];
    const token = randomUUID();
    let row;
    let timeouts = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      row = db.prepare(`SELECT * FROM courseware_page_work
        WHERE scope=? AND project=? AND page=? AND kind=? AND version=?`).get(...key, version);
      if (row?.state === 'rejected') throw Error(row.error);
      if (row?.state === 'approved' && kind === 'image') {
        db.exec('COMMIT');
        return {approved:true};
      }
      if (row && isRunning(row)) throw Error('此页正在处理，请读取进度');
      if (row && row.turn === turn && row.state === 'paused' && (row.attempts >= 2 || row.retry_at > Date.now()))
        throw Error(row.error || '审核已暂停，请稍后续审');
      db.prepare(`INSERT OR REPLACE INTO courseware_page_work
        (scope,project,page,kind,session,page_number,version,source,state,draft,draft_hash,attempts,turn,token,pid,expires)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...key, session, pageNumber, version, source, row?.draft ? 'reviewing' : 'running',
          row?.draft ?? null, row?.draft_hash ?? null, row?.turn === turn ? row.attempts : 0, turn, token, process.pid, Date.now() + leaseMs);
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
    const update = (fields, values) => {
      const result = db.prepare('UPDATE courseware_page_work SET ' + fields + ' WHERE token=?').run(...values, token);
      if (result.changes !== 1) throw Error('本页执行已被接替，请读取当前课件');
    };
    return {
      recordTimeout: () => {
        timeouts++;
        update("attempts=attempts+1,error=?", ["审核超时"]);
        return (row?.turn === turn ? row.attempts : 0) + timeouts;
      },
      token, draft:row?.draft,
      check: () => update('expires=?', [Date.now() + leaseMs]),
      saveDraft: draft => update("draft=?,draft_hash=?,state='reviewing'", [draft, progressHash(draft)]),
      finish: () => update("state='approved',token=NULL,error=NULL,retry_at=NULL", []),
      fail: (error, rejected = false) => db.prepare(`UPDATE courseware_page_work
        SET state=?,error=?,attempts=attempts+?,retry_at=?,token=NULL WHERE token=?`).run(
          rejected ? 'rejected' : 'paused', String(error?.message ?? error).slice(0,2000), timeouts ? 0 : 1, Date.now()+3000, token),
    };
  }

  close() { this.db.close(); }
}
