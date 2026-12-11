import { useCallback, useEffect, useState } from 'react'
import { Button, Card, Statistic } from 'antd'
import { PlusOutlined, UnorderedListOutlined } from '@ant-design/icons'
import { Link } from 'react-router-dom'
import { callAdmin } from '../../api/admin'
import type { DashboardData } from '../../api/types'
import { StateView } from '../../components/StateView'

export function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setData(await callAdmin<DashboardData>('getDashboard'))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  return (
    <StateView loading={loading} error={error} onRetry={load}>
      <div className="stats-grid">
        <Card><Statistic title="全部赛事" value={data?.tournamentCount ?? 0} /></Card>
        <Card><Statistic title="公开赛事" value={data?.visibleTournamentCount ?? 0} /></Card>
        <Card><Statistic title="待上传回放对阵" value={data?.pendingReplayMatches ?? 0} /></Card>
        <Card><Statistic title="解析失败任务" value={data?.failedReplayJobs ?? 0} /></Card>
      </div>
      <section className="panel">
        <h2 className="panel-title">快捷操作</h2>
        <div className="form-actions" style={{ marginTop: 0 }}>
          <Link to="/tournaments/new"><Button type="primary" icon={<PlusOutlined />}>创建赛事</Button></Link>
          <Link to="/tournaments"><Button icon={<UnorderedListOutlined />}>管理赛事</Button></Link>
          <Link to="/teams"><Button>战队与分组</Button></Link>
          <Link to="/matches"><Button>赛程管理</Button></Link>
          <Link to="/replays"><Button>回放审核</Button></Link>
        </div>
        <p className="muted" style={{ marginTop: 24, marginBottom: 0 }}>
          回放审核已接入工作台。积分榜仍需等待积分和同分排名规则确认。
        </p>
      </section>
    </StateView>
  )
}
