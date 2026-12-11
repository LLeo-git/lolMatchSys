import { useCallback, useEffect, useState } from 'react'
import { Button } from 'antd'
import { ArrowLeftOutlined } from '@ant-design/icons'
import { useNavigate, useParams } from 'react-router-dom'
import { callAdmin } from '../../api/admin'
import type { StageAutomationStatus, Tournament } from '../../api/types'
import { StateView } from '../../components/StateView'
import { BasicTournamentForm } from './BasicTournamentForm'
import { RulesEditor } from './RulesEditor'
import { AnnouncementsEditor } from './AnnouncementsEditor'
import { HonorsEditor } from './HonorsEditor'

export function TournamentEditPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [tournament, setTournament] = useState<Tournament | null>(null)
  const [automation, setAutomation] = useState<StageAutomationStatus | null>(null)
  const [loading, setLoading] = useState(Boolean(id))
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setError(null)
    try {
      const [tournament, automation] = await Promise.all([
        callAdmin<Tournament>('getTournament', { tournamentId: id }),
        callAdmin<StageAutomationStatus>('getStageAutomation', { tournamentId: id })
      ])
      setTournament(tournament)
      setAutomation(automation)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  function saved(value: Tournament) {
    if (!id) {
      navigate(`/tournaments/${value.id}/edit`, { replace: true })
      return
    }
    setTournament(value)
    void load()
  }

  return (
    <StateView loading={loading} error={error} onRetry={load}>
      <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/tournaments')} style={{ marginBottom: 12 }}>返回赛事列表</Button>
      <BasicTournamentForm key={tournament?.id ?? 'new'} tournament={tournament} onSaved={saved} />
      {tournament && automation && (
        <section className="panel">
          <h2 className="panel-title">自动阶段进度</h2>
          <p>报名：{automation.registration.used} / {automation.registration.total}，{automation.registration.ready ? '已满足满员条件' : '尚未满员'}</p>
          <p>
            战队：{automation.teams.locked} / {automation.teams.expected} 支已锁定，
            {automation.teams.complete} 支五人完整；{automation.teams.hasSchedule ? '已生成赛程' : '尚未生成赛程'}；
            待处理邀请 {automation.teams.pendingInvitations} 条。
          </p>
          <p className="muted">
            当前为{automation.config.enabled ? '自动推进' : '人工推进'}模式；进入比赛还需同时满足战队数量、全部锁定、五人完整、无待处理邀请和已生成赛程。
            结束阶段始终由管理员确认。
          </p>
        </section>
      )}
      {tournament && (
        <>
          <RulesEditor key={`rules-${tournament.id}`} tournament={tournament} />
          <HonorsEditor key={`honors-${tournament.id}`} tournament={tournament} />
          <AnnouncementsEditor tournamentId={tournament.id} />
        </>
      )}
    </StateView>
  )
}
