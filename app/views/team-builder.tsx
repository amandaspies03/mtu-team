'use client';
import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { useTeam } from '../../lib/data';
import { fullName, isVolunteer } from '../../lib/util';
import type { TeamEvent } from '../../lib/types';
import { ConfirmButton, Tag } from './ui';

/** First "Team A", "Team B"… not already used on this match. */
function nextName(used: string[]) {
  const have = new Set(used.map(n => n.trim().toLowerCase()));
  for (let i = 0; i < 26; i++) { const n = `Team ${String.fromCharCode(65 + i)}`; if (!have.has(n.toLowerCase())) return n; }
  return `Team ${used.length + 1}`;
}

/** Staff only: add teams, then place each volunteer on one. Shooters can't read match teams (database rule). */
export function TeamBuilder({ event }: { event: TeamEvent }) {
  const { sb, teams, teamMembers, memberById, attendance, reload } = useTeam();
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const evTeams = teams.filter(t => t.event_id === event.id);
  const onTeam = new Set(teamMembers.filter(tm => evTeams.some(t => t.id === tm.team_id)).map(tm => tm.member_id));
  const available = new Set(attendance.filter(a => a.event_id === event.id && (a.status === 'planned' || a.status === 'attended')).map(a => a.member_id));
  const byName = (a: string, b: string) => fullName(memberById(a)).localeCompare(fullName(memberById(b)));
  const unplaced = [...available].filter(id => !onTeam.has(id)).sort(byName);
  const people = isVolunteer(event) ? 'volunteer' : 'shooter';

  async function run(p: () => PromiseLike<{ error: { message: string } | null }>) {
    if (busy) return;
    setErr(''); setBusy(true);
    try {
      const { error } = await p();
      if (error) setErr(error.message); else await reload();
    } catch { setErr('Couldn’t save. Check your signal and try again.'); }
    setBusy(false);
  }
  const addTeam = () => run(() => sb.from('match_teams').insert({ event_id: event.id, name: nextName(evTeams.map(t => t.name)) }));
  const place = (team_id: string, member_id: string) => run(() => sb.from('match_team_members').insert({ team_id, member_id }));
  const unplace = (team_id: string, member_id: string, wasCaptain: boolean) => run(async () => {
    const r = await sb.from('match_team_members').delete().eq('team_id', team_id).eq('member_id', member_id);
    return r.error || !wasCaptain ? r : sb.from('match_teams').update({ captain_id: null }).eq('id', team_id);
  });
  const update = (id: string, change: { name?: string; nickname?: string | null; captain_id?: string }) => run(() => sb.from('match_teams').update(change).eq('id', id));

  return (
    <section className="panel teamBuilder">
      <div className="sectionTitle">
        <h2>Team builder</h2>
        <div className="noPrint"><button className="primary" disabled={busy} onClick={addTeam}><Plus size={15} /> Add team</button></div>
      </div>
      {err && <p className="alert" role="alert">{err}</p>}
      <p className="formNote">{available.size} {people}{available.size === 1 ? '' : 's'} · {onTeam.size} on a team · {unplaced.length} not placed</p>

      {unplaced.length > 0 && (
        <div className="tbPool noPrint">
          <h3>Not on a team yet</h3>
          {evTeams.length === 0 && <p className="formNote">Tap <b>Add team</b>, then put each {people} on a team here.</p>}
          <ul>
            {unplaced.map(id => (
              <li key={id}>
                <span>{fullName(memberById(id))}</span>
                {evTeams.length > 0 && <span className="tbPick">{evTeams.map(t => (
                  <button key={t.id} className="chip" disabled={busy} aria-label={`Put ${fullName(memberById(id))} on ${t.name}`} onClick={() => place(t.id, id)}>{t.name}</button>
                ))}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {available.size === 0 && <p className="formNote">No {people}s yet. They’ll show up here as they sign up, or use <b>Add shooters</b> below.</p>}

      <div className="teamGrid">
        {evTeams.map(t => {
          const ids = teamMembers.filter(tm => tm.team_id === t.id).map(tm => tm.member_id)
            .sort((a, b) => Number(b === t.captain_id) - Number(a === t.captain_id) || byName(a, b));
          return (
            <div key={t.id} className="teamCard">
              <div className="teamHead">
                <input className="tbName" aria-label="Team name" key={t.name} defaultValue={t.name} maxLength={60}
                  onBlur={x => { const v = x.target.value.trim(); if (!v) x.target.value = t.name; else if (v !== t.name) update(t.id, { name: v }); }} />
                <ConfirmButton className="iconBtn" confirmText="Delete?" label={`Delete ${t.name}`} disabled={busy} onConfirm={() => run(() => sb.from('match_teams').delete().eq('id', t.id))}><Trash2 size={14} /></ConfirmButton>
              </div>
              <input className="nick" aria-label={`${t.name} nickname`} defaultValue={t.nickname ?? ''} placeholder="Nickname (optional)" onBlur={x => x.target.value !== (t.nickname ?? '') && update(t.id, { nickname: x.target.value || null })} />
              <p className="formNote">{ids.length} shooter{ids.length === 1 ? '' : 's'}</p>
              <ul>
                {ids.map(id => (
                  <li key={id}>
                    <span>{fullName(memberById(id))} {t.captain_id === id && <Tag tone="brass">TC</Tag>}{!available.has(id) && <Tag tone="warn">Not available</Tag>}</span>
                    <span className="row noPrint">
                      {t.captain_id !== id && <button className="linkBtn" disabled={busy} onClick={() => update(t.id, { captain_id: id })}>Make TC</button>}
                      <button className="iconBtn" disabled={busy} aria-label={`Take ${fullName(memberById(id))} off ${t.name}`} onClick={() => unplace(t.id, id, t.captain_id === id)}><X size={14} /></button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
