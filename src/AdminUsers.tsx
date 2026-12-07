import { useMemo, useState } from 'react'

export type AdminUserProfile = {
  id: string
  display_name: string | null
  matric_number: string | null
  role: string
  email?: string | null
}

export default function AdminUsers({
  profiles,
  role,
  title,
  kicker,
}: {
  profiles: AdminUserProfile[]
  role: 'student' | 'driver' | 'admin'
  title: string
  kicker: string
}) {
  const [search, setSearch] = useState('')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return profiles.filter(p => {
      if (p.role !== role) return false
      if (!q) return true
      return (
        (p.display_name ?? '').toLowerCase().includes(q) ||
        (p.email ?? '').toLowerCase().includes(q) ||
        (p.matric_number ?? '').toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q)
      )
    })
  }, [profiles, role, search])

  return (
    <section className="admin-card">
      <div className="admin-card-head">
        <div>
          <span>{kicker}</span>
          <h2>{title} ({filtered.length})</h2>
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <input
          type="search"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={`Search ${title.toLowerCase()} by name, email, matric no, or ID...`}
          style={{
            width: '100%',
            maxWidth: 420,
            minHeight: 40,
            padding: '0 12px',
            borderRadius: 10,
            border: '1px solid var(--border, #dfe8e2)',
            background: 'var(--surface, #fff)',
            color: 'inherit',
          }}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="admin-empty">No {title.toLowerCase()} found.</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border, #dfe8e2)', color: 'var(--muted, #69776e)', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6 }}>
                <th style={{ padding: '10px 12px' }}>Name</th>
                <th style={{ padding: '10px 12px' }}>Email</th>
                <th style={{ padding: '10px 12px' }}>Matric No</th>
                <th style={{ padding: '10px 12px' }}>ID</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(user => (
                <tr key={user.id} style={{ borderBottom: '1px solid var(--border, #edf1ed)' }}>
                  <td style={{ padding: '12px', fontWeight: 700 }}>{user.display_name || '—'}</td>
                  <td style={{ padding: '12px' }}>{user.email || '—'}</td>
                  <td style={{ padding: '12px' }}>{user.matric_number || '—'}</td>
                  <td style={{ padding: '12px', fontFamily: 'monospace', fontSize: 12 }}>{user.id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
