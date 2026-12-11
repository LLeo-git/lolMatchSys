import { useCallback, useEffect, useRef, useState } from 'react'
import { App, Button, Input, InputNumber, List, Space, Tag } from 'antd'
import { callAdmin } from '../../api/admin'
import type { Announcement, ListResult, PublishStatus } from '../../api/types'
import { formatDateTime } from '../../utils/time'

const statusText: Record<PublishStatus, string> = { draft: '草稿', published: '已发布', withdrawn: '已撤回' }

export function AnnouncementsEditor({ tournamentId }: { tournamentId: string }) {
  const { message, modal } = App.useApp()
  const [items, setItems] = useState<Announcement[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [content, setContent] = useState('')
  const [sortOrder, setSortOrder] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const actionId = useRef(crypto.randomUUID())

  const load = useCallback(async () => {
    try {
      const result = await callAdmin<ListResult<Announcement>>('listAnnouncements', { tournamentId })
      setItems(result.items)
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '公告加载失败')
    }
  }, [tournamentId, message])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  async function save() {
    if (!content.trim()) {
      message.warning('请输入公告内容')
      return
    }
    setSubmitting(true)
    try {
      await callAdmin('saveAnnouncement', {
        tournamentId,
        announcementId: editingId,
        content,
        sortOrder,
        clientActionId: actionId.current,
      })
      message.success(editingId ? '公告已保存' : '公告草稿已创建')
      setEditingId(null)
      setContent('')
      setSortOrder(0)
      actionId.current = crypto.randomUUID()
      await load()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '保存失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function setStatus(item: Announcement, publishStatus: PublishStatus) {
    try {
      await callAdmin('setAnnouncementPublishStatus', { announcementId: item.id, publishStatus })
      message.success(`公告状态已更新为${statusText[publishStatus]}`)
      await load()
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '状态更新失败')
    }
  }

  function confirmStatus(item: Announcement, publishStatus: PublishStatus) {
    if (publishStatus !== 'withdrawn') {
      void setStatus(item, publishStatus)
      return
    }
    modal.confirm({
      title: '撤回公告',
      content: '撤回后，小程序将不再展示这条公告。',
      okButtonProps: { danger: true },
      onOk: () => setStatus(item, publishStatus),
    })
  }

  return (
    <section className="panel">
      <h2 className="panel-title">赛事公告</h2>
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Input.TextArea rows={3} maxLength={500} showCount value={content} onChange={(event) => setContent(event.target.value)} placeholder="输入短公告内容" />
        <Space wrap>
          <span>排序值</span>
          <InputNumber min={0} max={9999} precision={0} value={sortOrder} onChange={(value) => setSortOrder(value ?? 0)} />
          <Button type="primary" loading={submitting} onClick={save}>{editingId ? '保存公告修改' : '新建公告草稿'}</Button>
          {editingId && <Button onClick={() => { setEditingId(null); setContent(''); setSortOrder(0) }}>取消编辑</Button>}
        </Space>
      </Space>
      <List
        dataSource={items}
        locale={{ emptyText: '暂无公告' }}
        renderItem={(item) => (
          <List.Item
            actions={[
              <Button key="edit" type="link" onClick={() => { setEditingId(item.id); setContent(item.content); setSortOrder(item.sortOrder) }}>编辑</Button>,
              item.publishStatus !== 'published'
                ? <Button key="publish" type="link" onClick={() => confirmStatus(item, 'published')}>发布</Button>
                : <Button key="withdraw" type="link" danger onClick={() => confirmStatus(item, 'withdrawn')}>撤回</Button>,
            ]}
          >
            <List.Item.Meta
              title={<Space><Tag color={item.publishStatus === 'published' ? 'green' : 'default'}>{statusText[item.publishStatus]}</Tag><span>排序 {item.sortOrder}</span></Space>}
              description={<><div>{item.content}</div><div className="announcement-meta">发布时间：{formatDateTime(item.publishedAt)}</div></>}
            />
          </List.Item>
        )}
      />
    </section>
  )
}
