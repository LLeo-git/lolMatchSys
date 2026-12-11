import { useCallback, useEffect, useState } from 'react'
import { App, Button, Card, Input, Modal, Select, Space, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { callAdmin } from '../../api/admin'
import type {
  GroupItem,
  ListResult,
  RegistrationCenter,
  RegistrationItem,
  TeamDetail,
  TeamMember,
  TeamSummary,
  Tournament,
} from '../../api/types'
import { StateView } from '../../components/StateView'
import { createActionId } from '../../utils/action'

const positionLabels = { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' }
const positionOptions = Object.entries(positionLabels).map(([value, label]) => ({ value, label }))
type Position = TeamMember['position']

type TeamEditor = {
  team: TeamDetail | null
  name: string
  captainPlayerId: string
  memberIds: string[]
  positions: Record<string, Position>
}

type GroupEditor = {
  id?: string
  name: string
}

export function TeamsPage() {
  const { message, modal } = App.useApp()
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [tournamentId, setTournamentId] = useState('')
  const [status, setStatus] = useState('active')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [teams, setTeams] = useState<TeamSummary[]>([])
  const [groups, setGroups] = useState<GroupItem[]>([])
  const [registrations, setRegistrations] = useState<RegistrationItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editor, setEditor] = useState<TeamEditor | null>(null)
  const [groupEditor, setGroupEditor] = useState<GroupEditor | null>(null)
  const [saving, setSaving] = useState(false)

  const loadTournaments = useCallback(async () => {
    try {
      const list = await callAdmin<ListResult<Tournament>>('listTournaments', { limit: 100 })
      setTournaments(list.items)
      setTournamentId((current) => current || list.items[0]?.id || '')
      if (!list.items.length) setLoading(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '赛事加载失败')
      setLoading(false)
    }
  }, [])

  const loadData = useCallback(async () => {
    if (!tournamentId) return
    setLoading(true)
    setError(null)
    try {
      const [teamResult, groupResult, registrationResult] = await Promise.all([
        callAdmin<ListResult<TeamSummary>>('listTeams', {
          tournamentId,
          status,
          search: search || undefined,
          limit: 100,
        }),
        callAdmin<ListResult<GroupItem>>('listGroups', { tournamentId, limit: 100 }),
        callAdmin<RegistrationCenter>('listRegistrations', { tournamentId, status: 'active', limit: 100 }),
      ])
      setTeams(teamResult.items)
      setGroups(groupResult.items)
      setRegistrations(registrationResult.items)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '战队数据加载失败')
    } finally {
      setLoading(false)
    }
  }, [tournamentId, status, search])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadTournaments() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadTournaments])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadData() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadData])

  function registrationFor(playerId: string) {
    return registrations.find((item) => item.playerId === playerId)
  }

  function openCreate() {
    setEditor({ team: null, name: '', captainPlayerId: '', memberIds: [], positions: {} })
  }

  async function openEdit(team: TeamSummary) {
    try {
      const detail = await callAdmin<TeamDetail>('getTeam', { teamId: team.id })
      setEditor({
        team: detail,
        name: detail.team.name,
        captainPlayerId: detail.team.captainPlayerId,
        memberIds: detail.members.map((member) => member.playerId),
        positions: Object.fromEntries(detail.members.map((member) => [member.playerId, member.position])),
      })
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '战队详情加载失败')
    }
  }

  function changeMembers(memberIds: string[]) {
    if (!editor) return
    if (memberIds.length > 5) {
      message.warning('每队最多 5 人')
      return
    }
    const positions = Object.fromEntries(memberIds.map((playerId) => [
      playerId,
      editor.positions[playerId] || registrationFor(playerId)?.position || 'top',
    ])) as Record<string, Position>
    setEditor({
      ...editor,
      memberIds,
      positions,
      captainPlayerId: memberIds.includes(editor.captainPlayerId) ? editor.captainPlayerId : '',
    })
  }

  async function saveTeam() {
    if (!editor) return
    if (!editor.name.trim()) {
      message.warning('请输入队名')
      return Promise.reject(new Error('name-required'))
    }
    if (!editor.memberIds.length) {
      message.warning('请选择成员')
      return Promise.reject(new Error('members-required'))
    }
    if (!editor.captainPlayerId) {
      message.warning('请选择队长')
      return Promise.reject(new Error('captain-required'))
    }
    setSaving(true)
    try {
      await callAdmin('saveTeam', {
        teamId: editor.team?.team.id,
        tournamentId,
        name: editor.name.trim(),
        captainPlayerId: editor.captainPlayerId,
        members: editor.memberIds.map((playerId) => ({
          playerId,
          position: editor.positions[playerId],
        })),
        clientActionId: editor.team ? undefined : createActionId('admin-team'),
      })
      message.success(editor.team ? '战队已保存' : '战队已创建')
      setEditor(null)
      await loadData()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '保存失败')
      return Promise.reject(reason)
    } finally {
      setSaving(false)
    }
  }

  async function saveGroup() {
    if (!groupEditor?.name.trim()) {
      message.warning('请输入分组名称')
      return Promise.reject(new Error('group-name-required'))
    }
    setSaving(true)
    try {
      await callAdmin('saveGroup', {
        groupId: groupEditor.id,
        tournamentId,
        name: groupEditor.name.trim(),
        clientActionId: groupEditor.id ? undefined : createActionId('admin-group'),
      })
      message.success('分组已保存')
      setGroupEditor(null)
      await loadData()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '分组保存失败')
      return Promise.reject(reason)
    } finally {
      setSaving(false)
    }
  }

  function lock(team: TeamSummary) {
    const locked = team.status !== 'locked'
    modal.confirm({
      title: locked ? '锁定阵容' : '解锁阵容',
      content: locked ? `确定锁定「${team.name}」吗？锁定后选手不能自行修改。` : `确定解锁「${team.name}」吗？`,
      async onOk() {
        try {
          await callAdmin('lockTeam', { teamId: team.id, locked })
          message.success(locked ? '已锁定' : '已解锁')
          await loadData()
        } catch (reason) {
          message.error(reason instanceof Error ? reason.message : '操作失败')
          return Promise.reject(reason)
        }
      },
    })
  }

  function disband(team: TeamSummary) {
    let reason = ''
    modal.confirm({
      title: '解散战队',
      content: (
        <div>
          <p>将解散「{team.name}」并移除所有有效成员。</p>
          <Input.TextArea rows={3} maxLength={200} placeholder="解散原因（必填）" onChange={(event) => { reason = event.target.value }} />
        </div>
      ),
      okButtonProps: { danger: true },
      async onOk() {
        if (!reason.trim()) {
          message.warning('请填写解散原因')
          return Promise.reject(new Error('reason-required'))
        }
        try {
          await callAdmin('disbandTeam', { teamId: team.id, reason: reason.trim() })
          message.success('战队已解散')
          await loadData()
        } catch (reasonValue) {
          message.error(reasonValue instanceof Error ? reasonValue.message : '解散失败')
          return Promise.reject(reasonValue)
        }
      },
    })
  }

  async function assignGroup(team: TeamSummary, value: string) {
    try {
      await callAdmin('assignGroup', { teamId: team.id, groupId: value || null })
      message.success('分组已更新')
      await loadData()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '分组更新失败')
    }
  }

  const columns: ColumnsType<TeamSummary> = [
    { title: '队名', dataIndex: 'name', width: 180 },
    { title: '队长', render: (_, row) => row.captainProfile?.displayGameId || '—', width: 220 },
    { title: '人数', render: (_, row) => `${row.memberCount} / ${row.maxMembers}`, width: 90 },
    { title: '状态', dataIndex: 'status', width: 100, render: (value) => <Tag color={value === 'locked' ? 'green' : value === 'forming' ? 'blue' : 'default'}>{value === 'locked' ? '已锁定' : value === 'forming' ? '组队中' : '已解散'}</Tag> },
    { title: '来源', dataIndex: 'source', width: 90, render: (value) => value === 'admin' ? '管理代建' : '选手创建' },
    {
      title: '分组',
      width: 190,
      render: (_, row) => (
        <Select
          style={{ width: 170 }}
          value={row.groupId || ''}
          onChange={(value) => assignGroup(row, value)}
          options={[{ value: '', label: '未分组' }, ...groups.map((group) => ({ value: group.id, label: group.name }))]}
        />
      ),
    },
    {
      title: '操作',
      width: 300,
      render: (_, row) => row.status !== 'disbanded' && (
        <Space wrap>
          <Button size="small" onClick={() => openEdit(row)}>编辑</Button>
          <Button size="small" onClick={() => lock(row)}>{row.status === 'locked' ? '解锁' : '锁定'}</Button>
          <Button danger size="small" onClick={() => disband(row)}>解散</Button>
        </Space>
      ),
    },
  ]

  const groupColumns: ColumnsType<GroupItem> = [
    { title: '分组名称', dataIndex: 'name' },
    { title: '战队数', dataIndex: 'teamCount', width: 100 },
    { title: '操作', width: 100, render: (_, row) => <Button size="small" onClick={() => setGroupEditor({ id: row.id, name: row.name })}>编辑</Button> },
  ]

  return (
    <div>
      <div className="panel" style={{ marginBottom: 16 }}>
        <Space wrap size={12}>
          <Select style={{ minWidth: 220 }} placeholder="选择赛事" value={tournamentId || undefined} onChange={setTournamentId} options={tournaments.map((item) => ({ value: item.id, label: item.name }))} />
          <Select value={status} onChange={setStatus} options={[
            { value: 'active', label: '存续战队' },
            { value: 'forming', label: '组队中' },
            { value: 'locked', label: '已锁定' },
            { value: 'disbanded', label: '已解散' },
            { value: 'all', label: '全部状态' },
          ]} />
          <Input style={{ width: 200 }} value={searchInput} onChange={(event) => setSearchInput(event.target.value)} onPressEnter={() => setSearch(searchInput.trim())} placeholder="输入完整队名" />
          <Button onClick={() => setSearch(searchInput.trim())}>查询</Button>
          <Button type="primary" onClick={openCreate}>代建战队</Button>
          <Button onClick={() => setGroupEditor({ name: '' })}>新建分组</Button>
        </Space>
      </div>

      <StateView loading={loading} error={error} onRetry={loadData} empty={!teams.length} emptyText="暂无符合条件的战队">
        <div className="panel" style={{ padding: 0 }}>
          <Table rowKey="id" columns={columns} dataSource={teams} pagination={false} scroll={{ x: 1300 }} />
        </div>
      </StateView>

      <Card title="分组管理" style={{ marginTop: 16 }} styles={{ body: { paddingTop: 0 } }}>
        <Table rowKey="id" columns={groupColumns} dataSource={groups} pagination={false} size="small" />
      </Card>

      <Modal
        title={editor?.team ? '编辑战队' : '代建战队'}
        open={Boolean(editor)}
        onCancel={() => setEditor(null)}
        onOk={saveTeam}
        confirmLoading={saving}
        width={680}
        destroyOnHidden
      >
        {editor && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Input value={editor.name} maxLength={40} onChange={(event) => setEditor({ ...editor, name: event.target.value })} placeholder="队名" />
            <Select
              mode="multiple"
              style={{ width: '100%' }}
              value={editor.memberIds}
              onChange={changeMembers}
              optionFilterProp="label"
              placeholder="选择 1 到 5 名成员"
              options={registrations.map((item) => ({
                value: item.playerId,
                label: `${item.profile.displayGameId}（${item.profile.nickname}）`,
              }))}
            />
            <Select
              style={{ width: '100%' }}
              value={editor.captainPlayerId || undefined}
              onChange={(value) => setEditor({ ...editor, captainPlayerId: value })}
              placeholder="从已选成员中指定队长"
              options={editor.memberIds.map((playerId) => ({
                value: playerId,
                label: registrationFor(playerId)?.profile.displayGameId || playerId,
              }))}
            />
            {editor.memberIds.map((playerId) => {
              const registration = registrationFor(playerId)
              return (
                <Space key={playerId} style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{registration?.profile.displayGameId || playerId}</span>
                  <Select
                    style={{ width: 140 }}
                    value={editor.positions[playerId]}
                    onChange={(value) => setEditor({ ...editor, positions: { ...editor.positions, [playerId]: value } })}
                    options={positionOptions}
                  />
                </Space>
              )
            })}
          </Space>
        )}
      </Modal>

      <Modal
        title={groupEditor?.id ? '编辑分组' : '新建分组'}
        open={Boolean(groupEditor)}
        onCancel={() => setGroupEditor(null)}
        onOk={saveGroup}
        confirmLoading={saving}
        destroyOnHidden
      >
        {groupEditor && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Input value={groupEditor.name} maxLength={40} onChange={(event) => setGroupEditor({ ...groupEditor, name: event.target.value })} placeholder="分组名称，例如 A 组" />
          </Space>
        )}
      </Modal>
    </div>
  )
}
