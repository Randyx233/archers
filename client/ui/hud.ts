import { MAP_HALF } from '../../shared/constants.js';
import { SKILL_BY_ID, SKILLS, type Rarity, type SkillId } from '../../shared/skills.js';
import type { GameState } from '../state.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const RCOL: Record<Rarity, string> = { common: '#38a1f3', rare: '#f4a261', epic: '#b5179e' };
const RNAME: Record<Rarity, string> = { common: '普通', rare: '稀有', epic: '史诗' };
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');

export class Hud {
  private last: Record<string, string> = {};
  private cardKey = '';
  private mm = $<HTMLCanvasElement>('minimap').getContext('2d')!;
  onPick: (skill: SkillId) => void = () => {};
  private bannerTimer = 0;

  constructor() {
    const box = $('cards');
    const handleTap = (e: Event) => {
      const card = (e.target as HTMLElement | null)?.closest?.('.card') as HTMLElement | null;
      if (!card || !card.dataset.id) return;
      e.preventDefault();
      e.stopPropagation();
      this.onPick(card.dataset.id as SkillId);
    };
    box.addEventListener('touchstart', handleTap, { passive: false });
    box.addEventListener('pointerdown', handleTap);
    box.addEventListener('click', handleTap);
  }

  private setText(id: string, v: string) {
    if (this.last[id] !== v) { this.last[id] = v; $(id).textContent = v; }
  }
  private setWidth(id: string, frac: number) {
    const v = `${Math.max(0, Math.min(1, frac)) * 100}%`;
    if (this.last[id] !== v) { this.last[id] = v; $(id).style.width = v; }
  }

  update(st: GameState, ping: number, fps: number) {
    const me = st.me;
    if (me) {
      this.setText('lvl', `LV ${me.lvl}`);
      this.setText('xpText', `EXP ${me.exp} / ${me.expNeed}`);
      this.setWidth('xpBar', me.exp / me.expNeed);
      this.renderSkills(me.skills);
      this.renderCards(me.pending, me.queued, me.skills);
    }
    this.setText('ping', `${Math.round(ping)} ms`);
    this.setText('fps', `${Math.round(fps)} fps`);
    this.setText('online', `👤 真人 ${st.humans} · 🤖 电脑 ${st.bots}`);

    const bossBar = $('bossBar'), bossTimer = $('bossTimer');
    if (st.boss) {
      bossBar.classList.remove('hidden');
      bossTimer.classList.add('hidden');
      this.setWidth('bossHp', st.boss.hp / st.boss.maxHp);
    } else {
      bossBar.classList.add('hidden');
      const show = st.bossIn > 0;
      bossTimer.classList.toggle('hidden', !show);
      if (show) bossTimer.textContent = `👹 世界 Boss ${st.bossIn}s 后刷新`;
    }

    // Classic Arrow.io Leaderboard with Human (👤) vs Bot (🤖) indicators & header count
    const myScore = me?.score ?? 0;
    const lbKey = st.lb.map((e) => `${e.id}:${e.score}:${e.bot}`).join('|') + `/${st.myId}:${myScore}:${st.humans}:${st.bots}`;
    if (this.last.lb !== lbKey) {
      this.last.lb = lbKey;
      const header = `<div class="lbHead"><span>排行榜</span><span>👤${st.humans} 🤖${st.bots}</span></div>`;
      const top5 = st.lb.slice(0, 5);
      const myRankIdx = st.lb.findIndex((e) => e.id === st.myId);
      const myName = st.self?.name ?? '我';
      const rowsHtml = top5.map((e, i) =>
        `<div class="row ${e.id === st.myId ? 'me' : ''}"><span class="rk">#${i + 1}</span><span class="nm">${e.bot ? '🤖 ' : '👤 '}${escapeHtml(e.name)}</span><span class="sc">${e.score}</span></div>`,
      ).join('');
      const myRankStr = myRankIdx >= 0 ? `#${myRankIdx + 1}` : `#${Math.max(top5.length + 1, st.online)}`;
      const myFooter = `<div class="row myRow"><span class="rk">${myRankStr}</span><span class="nm">👤 ${escapeHtml(myName)}</span><span class="sc">${myScore}</span></div>`;
      $('leaderboard').innerHTML = header + rowsHtml + myFooter;
    }
    this.drawMinimap(st);
  }

  private renderSkills(skills: Partial<Record<SkillId, number>>) {
    const key = Object.entries(skills).map(([k, v]) => `${k}${v}`).join();
    if (this.last.skills === key) return;
    this.last.skills = key;
    $('skillBar').innerHTML = SKILLS.filter((s) => (skills[s.id] ?? 0) > 0)
      .map((s) => `<span title="${s.name}">${s.icon}${(skills[s.id] ?? 0) > 1 ? `<b>${skills[s.id]}</b>` : ''}</span>`).join('');
  }

  private renderCards(pending: SkillId[] | null, queued: number, skills: Partial<Record<SkillId, number>>) {
    const key = (pending ?? []).join(',');
    const box = $('cards');
    if (key !== this.cardKey) {
      this.cardKey = key;
      if (!pending || pending.length === 0) {
        box.innerHTML = '';
        return;
      }
      box.innerHTML = pending.map((id, i) => {
        const s = SKILL_BY_ID[id];
        const have = skills[id] ?? 0;
        return `<div class="card" data-id="${id}" style="--c:${RCOL[s.rarity]};--d:${i * 0.06}s">
          <div class="key">${i + 1}</div>
          <div class="face">
            <div class="ic">${s.icon}</div>
            <div class="rk">${RNAME[s.rarity]}</div>
          </div>
          <div class="nm">${s.name}</div>
          <div class="st">${have ? `Lv.${have} → Lv.${have + 1}` : '✨ 新技能'}</div>
          <div class="ds">${s.desc}</div>
        </div>`;
      }).join('') + `<div id="cardMore" class="more hidden"></div>`;
    }
    const moreEl = document.getElementById('cardMore');
    if (moreEl) {
      moreEl.classList.toggle('hidden', queued <= 0);
      if (queued > 0) moreEl.textContent = `+${queued} 次升级待选`;
    }
  }

  clearCards() { this.cardKey = ''; $('cards').innerHTML = ''; }

  feed(text: string) {
    const box = $('feed');
    const d = document.createElement('div');
    d.textContent = text;
    box.appendChild(d);
    while (box.childElementCount > 4) box.firstElementChild!.remove();
    setTimeout(() => d.classList.add('out'), 4500);
    setTimeout(() => d.remove(), 5100);
  }

  banner(text: string) {
    const b = $('banner');
    b.textContent = text;
    b.classList.remove('show');
    void b.offsetWidth;
    b.classList.add('show');
    clearTimeout(this.bannerTimer);
  }

  private drawMinimap(st: GameState) {
    const c = this.mm, S = 136, k = S / (MAP_HALF * 2);
    c.clearRect(0, 0, S, S);
    c.fillStyle = 'rgba(40, 52, 68, 0.9)';
    c.fillRect(0, 0, S, S);

    // Bush zones on radar
    c.fillStyle = 'rgba(118, 184, 67, 0.65)';
    for (const b of st.map.bushes) {
      c.fillRect((b.x - b.hx + MAP_HALF) * k, (b.y - b.hy + MAP_HALF) * k, Math.max(2, b.hx * 2 * k), Math.max(2, b.hy * 2 * k));
    }
    // Walls on radar
    c.fillStyle = 'rgba(56, 161, 243, 0.7)';
    for (const o of st.map.obstacles) {
      c.fillRect((o.x - o.hx + MAP_HALF) * k, (o.y - o.hy + MAP_HALF) * k, Math.max(1.5, o.hx * 2 * k), Math.max(1.5, o.hy * 2 * k));
    }
    // Hearts on radar
    c.fillStyle = '#ff2a55';
    for (const o of st.orbs.values()) {
      if (o.k === 2) {
        c.beginPath();
        c.arc((o.rx + MAP_HALF) * k, (o.ry + MAP_HALF) * k, 2.5, 0, 7);
        c.fill();
      }
    }
    // Elite monsters on radar
    c.fillStyle = '#c77dff';
    for (const m of st.monsters.values()) {
      if (m.elite) {
        c.beginPath();
        c.arc((m.rx + MAP_HALF) * k, (m.ry + MAP_HALF) * k, 2.8, 0, 7);
        c.fill();
      }
    }
    if (st.boss) {
      c.fillStyle = '#f72585';
      c.beginPath();
      c.arc((st.boss.x + MAP_HALF) * k, (st.boss.y + MAP_HALF) * k, 4, 0, 7);
      c.fill();
    }
    for (const p of st.players.values()) {
      if (p.dead) continue;
      const me = p.id === st.myId;
      const x = ((me ? st.px : p.rx) + MAP_HALF) * k;
      const y = ((me ? st.py : p.ry) + MAP_HALF) * k;
      c.fillStyle = me ? '#ffd166' : hex(p.color);
      c.beginPath();
      c.arc(x, y, me ? 3.6 : 2.5, 0, 7);
      c.fill();
    }
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
