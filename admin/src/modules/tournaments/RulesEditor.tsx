import { useState } from 'react'
import { App, Button, Input } from 'antd'
import { DeleteOutlined, PlusOutlined, SendOutlined } from '@ant-design/icons'
import { callAdmin } from '../../api/admin'
import type { RuleSection, Tournament } from '../../api/types'
import { formatDateTime } from '../../utils/time'

export function RulesEditor({ tournament }: { tournament: Tournament }) {
  const { message } = App.useApp()
  const [sections, setSections] = useState<RuleSection[]>(tournament.rulesDraftSections)
  const [publishedAt, setPublishedAt] = useState(tournament.rulesPublishedAt)
  const [saving, setSaving] = useState<'draft' | 'publish' | null>(null)

  function update(index: number, field: 'title' | 'content', value: string) {
    setSections((current) => current.map((section, position) => position === index ? { ...section, [field]: value } : section))
  }

  async function saveDraft() {
    const normalized = sections.map((section, index) => ({ ...section, sortOrder: index }))
    await callAdmin('saveRules', { tournamentId: tournament.id, sections: normalized })
    setSections(normalized)
    return normalized
  }

  async function handleSave() {
    setSaving('draft')
    try {
      await saveDraft()
      message.success('规则草稿已保存，公开版本未改变')
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '保存失败')
    } finally {
      setSaving(null)
    }
  }

  async function handlePublish() {
    setSaving('publish')
    try {
      await saveDraft()
      const result = await callAdmin<{ publishedAt: string }>('publishRules', { tournamentId: tournament.id })
      setPublishedAt(result.publishedAt)
      message.success('规则已发布到小程序')
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '发布失败')
    } finally {
      setSaving(null)
    }
  }

  return (
    <section className="panel">
      <h2 className="panel-title">赛事规则</h2>
      <p className="muted">公开版本发布时间：{formatDateTime(publishedAt)}。保存草稿不会影响小程序已公开内容。</p>
      {sections.map((section, index) => (
        <div className="rules-section" key={`${index}-${sections.length}`}>
          <div className="rules-section-heading">
            <Input value={section.title} onChange={(event) => update(index, 'title', event.target.value)} placeholder={`第 ${index + 1} 段标题`} maxLength={100} />
            <Button danger icon={<DeleteOutlined />} aria-label="删除规则段落" onClick={() => setSections((current) => current.filter((_, position) => position !== index))} />
          </div>
          <Input.TextArea rows={4} value={section.content} onChange={(event) => update(index, 'content', event.target.value)} placeholder="规则内容" maxLength={10000} showCount />
        </div>
      ))}
      <div className="form-actions">
        <Button icon={<PlusOutlined />} onClick={() => setSections((current) => [...current, { title: '', content: '', sortOrder: current.length }])}>添加段落</Button>
        <Button loading={saving === 'draft'} onClick={handleSave}>保存草稿</Button>
        <Button type="primary" icon={<SendOutlined />} loading={saving === 'publish'} onClick={handlePublish}>保存并发布</Button>
      </div>
    </section>
  )
}
