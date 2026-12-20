import { useState, useEffect } from 'react'
import { apiClient } from '@/lib/api'
import { toast } from 'sonner'
import { Send, MessageSquare, AlertCircle } from 'lucide-react'

export default function StudentMessages() {
  const [messages, setMessages] = useState([])
  const [newMessage, setNewMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [isUrgent, setIsUrgent] = useState(false)

  const studentId = sessionStorage.getItem('userId')

  useEffect(() => {
    if (studentId) {
      loadMessages()
    } else {
      setLoading(false)
    }
  }, [studentId])

  const loadMessages = async () => {
    try {
      const res = await apiClient('/api/student/messages')
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to load messages')
      setMessages(data?.messages || [])
    } catch (err) {
      console.error('Failed to load messages:', err)
    } finally {
      setLoading(false)
    }
  }

  const sendMessage = async () => {
    if (!newMessage.trim()) {
      toast.error('Please enter a message')
      return
    }

    try {
      const res = await apiClient('/api/student/messages', {
        method: 'POST',
        body: JSON.stringify({
          message: newMessage.trim(),
          is_urgent: isUrgent,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to send message')
      toast.success('Message sent to admin')
      setNewMessage('')
      setIsUrgent(false)
      if (data?.message) {
        setMessages(prev => [...prev, data.message])
      } else {
        loadMessages()
      }
    } catch (err) {
      toast.error(err.message || 'Failed to send message')
    }
  }

  if (loading) {
    return <div className="text-center py-12 text-[#94A3B8] text-sm">Loading messages...</div>
  }

  return (
    <div className="aegis-editorial max-w-3xl mx-auto space-y-5 pb-8">
      <div>
        <p className="aegis-kicker">Direct Support</p>
        <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-4xl text-white mt-2">Messages</h1>
        <p className="text-sm text-slate-400 mt-2">Contact the administration desk and follow replies in this thread.</p>
      </div>
      <hr className="aegis-rule" />

      {/* Messages Display */}
      <section aria-labelledby="message-history-heading" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3 border-b border-white/[0.1] pb-2">
        <h2 id="message-history-heading" className="text-xs font-semibold uppercase tracking-wider text-slate-300">Message thread</h2>
        <span className="text-[11px] font-mono text-slate-500 tabular-nums">{messages.length} {messages.length === 1 ? 'message' : 'messages'}</span>
      </div>
      <div role="log" aria-label="Message history" aria-live="polite" className="border-y border-white/[0.12] py-4 px-1 h-[55vh] min-h-[260px] max-h-[480px] overflow-y-auto space-y-3">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-[#94A3B8]">
            <MessageSquare className="w-10 h-10 mb-3 text-[#64748B]" />
            <p className="text-sm">No messages yet. Send a message to the administration desk.</p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`p-3.5 border-l-2 ${
                msg.sender === 'admin'
                  ? 'bg-emerald-500/[0.05] border-emerald-400/50 ml-6 sm:ml-10'
                  : 'bg-white/[0.025] border-white/[0.18] mr-6 sm:mr-10'
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xs font-semibold text-white">
                  {msg.sender === 'admin' ? 'Admin' : 'You'}
                </span>
                {msg.is_urgent && <AlertCircle className="w-3.5 h-3.5 text-red-400" />}
                <span className="text-[11px] text-[#64748B]">
                  {msg.created_at ? new Date(msg.created_at).toLocaleString() : ''}
                </span>
              </div>
              <p className="text-sm text-neutral-200 leading-relaxed">{msg.message}</p>
              {msg.reply && (
                <div className="mt-2.5 p-2.5 border-l border-white/[0.18] bg-white/[0.025] text-xs text-[#94A3B8]">
                  <span className="font-semibold text-emerald-400">Admin Reply:</span> {msg.reply}
                </div>
              )}
            </div>
          ))
        )}
      </div>
      </section>

      {/* Message Input */}
      <div className="border-b border-white/[0.12] py-4">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 mb-3">Compose message</h2>
        <div className="flex flex-col sm:flex-row gap-3">
          <textarea
            value={newMessage}
            onChange={(e) => setNewMessage(e.target.value)}
            placeholder="Type your message here..."
            className="flex-1 px-4 py-3 rounded-xl bg-[#000000] text-white placeholder-[#64748B] border border-white/[0.12] focus:border-emerald-400/60 focus:outline-none resize-none text-sm"
            rows={2}
          />
          <button
            onClick={sendMessage}
            disabled={!newMessage.trim()}
            className="min-h-[44px] sm:self-end px-6 py-2.5 rounded-full bg-white hover:bg-neutral-200 text-black font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-40 cursor-pointer"
          >
            <Send className="w-4 h-4" /> Send
          </button>
        </div>
        <label className="inline-flex items-center gap-2.5 mt-3 min-h-[36px] cursor-pointer">
          <input
            type="checkbox"
            checked={isUrgent}
            onChange={(e) => setIsUrgent(e.target.checked)}
            className="w-4 h-4 accent-red-500 rounded"
          />
          <span className="text-xs font-medium text-[#94A3B8]">Mark as urgent</span>
        </label>
      </div>
    </div>
  )
}
