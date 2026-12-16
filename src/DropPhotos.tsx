import { ChangeEvent, useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import { useAccess } from './access'
import { dropRegistrationRequest } from './dropRegistrationClient'
import { canReadApprovedRegistrationPhotos } from './dropRegistrationShared'

type Photo = { id: string; file_name: string; storage_path: string; mime_type: string | null; created_at: string; url?: string }
type RegistrationPhoto = { name: string; caption: string; url: string }
const bucket = 'movidos-documents'

export default function DropPhotos({ dropId }: { dropId: string | null }) {
  const { profile, permissions } = useAccess()
  const canReadRegistration = canReadApprovedRegistrationPhotos(profile, permissions)
  const [registrationPhotos, setRegistrationPhotos] = useState<RegistrationPhoto[]>([])
  const [registrationError, setRegistrationError] = useState('')
  const [registrationVersion, setRegistrationVersion] = useState(0)
  const [registrationLoading, setRegistrationLoading] = useState(false)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const input = useRef<HTMLInputElement>(null)

  const load = async () => {
    const client = supabase
    if (!client || !dropId) return
    const { data, error } = await client.from('drop_documents').select('id,file_name,storage_path,mime_type,created_at').eq('drop_id', dropId).eq('kind', 'foto').eq('is_active', true).order('created_at', { ascending: false })
    if (error) { setMessage(error.message); return }
    const rows = await Promise.all((data ?? []).map(async photo => {
      const { data: signed } = await client.storage.from(bucket).createSignedUrl(photo.storage_path, 3600)
      return { ...photo, url: signed?.signedUrl } as Photo
    }))
    setPhotos(rows)
  }
  useEffect(() => { setPhotos([]); setMessage(''); void load() }, [dropId])
  useEffect(() => {
    let current = true
    setRegistrationPhotos([]); setRegistrationError(''); setRegistrationLoading(false)
    if (!dropId || !canReadRegistration || !supabase) return
    const client = supabase
    setRegistrationLoading(true)
    void (async () => {
      try {
        const session = await client.auth.getSession()
        if (session.error || !session.data.session?.access_token) throw new Error('Entre novamente para consultar as fotos do pre-cadastro.')
        const result = await dropRegistrationRequest({ mode: 'approved-photos', dropId }, session.data.session.access_token)
        if (current) setRegistrationPhotos(result.photos)
      } catch (error) {
        if (current) setRegistrationError(error instanceof Error ? error.message : 'Nao foi possivel carregar as fotos do pre-cadastro.')
      } finally { if (current) setRegistrationLoading(false) }
    })()
    return () => { current = false }
  }, [dropId, canReadRegistration, registrationVersion])

  const downloadRegistrationPhoto = async (photo: RegistrationPhoto) => {
    setRegistrationError('')
    try {
      const response = await fetch(photo.url, { referrerPolicy: 'no-referrer' })
      if (!response.ok) throw new Error('Foto indisponivel ou link expirado. Atualize as fotos e tente novamente.')
      const url = URL.createObjectURL(await response.blob())
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = photo.name; anchor.click()
      URL.revokeObjectURL(url)
    } catch (error) { setRegistrationError(error instanceof Error ? error.message : 'Nao foi possivel baixar a foto do pre-cadastro.') }
  }

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])]
    if (!supabase || !dropId || !files.length) return
    const invalid = files.find(file => !file.type.startsWith('image/') || file.size > 10 * 1024 * 1024)
    if (invalid) { setMessage('Envie somente imagens de até 10 MB cada.'); return }
    setBusy(true); setMessage('')
    const { data: auth } = await supabase.auth.getUser()
    for (const file of files) {
      const safeName = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '-')
      const path = `drops/${dropId}/fotos/${crypto.randomUUID()}-${safeName}`
      const uploaded = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false })
      if (uploaded.error) { setMessage(uploaded.error.message); break }
      const saved = await supabase.from('drop_documents').insert({ drop_id: dropId, kind: 'foto', file_name: file.name, storage_path: path, mime_type: file.type, uploaded_by: auth.user?.id ?? null })
      if (saved.error) { await supabase.storage.from(bucket).remove([path]); setMessage(saved.error.message); break }
    }
    if (input.current) input.current.value = ''
    setBusy(false); await load()
  }

  const download = async (photo: Photo) => {
    if (!supabase) return
    const { data, error } = await supabase.storage.from(bucket).download(photo.storage_path)
    if (error) { setMessage(error.message); return }
    const url = URL.createObjectURL(data)
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = photo.file_name; anchor.click()
    URL.revokeObjectURL(url)
  }
  const remove = async (photo: Photo) => {
    if (!supabase) return
    const reason = window.prompt(`Informe obrigatoriamente o motivo para remover a foto ${photo.file_name}:`)?.trim()
    if (!reason) { setMessage('A observação é obrigatória. A foto não foi removida.'); return }
    setBusy(true); setMessage('')
    const { data: auth } = await supabase.auth.getUser()
    const { error } = await supabase.from('drop_documents').update({ is_active: false, deactivated_reason: reason, deactivated_at: new Date().toISOString(), deactivated_by: auth.user?.id ?? null }).eq('id', photo.id)
    if (error) setMessage(error.message)
    setBusy(false); await load()
  }

  return <section className="form-section drop-photos">
    <h3>Fotos do ponto</h3>
    {!dropId ? <p className="financial-hint">Salve o cadastro primeiro. Depois abra-o para anexar as fotos da fachada e do espaço interno.</p> : <>
      <label className="photo-upload">Anexar fotos<input ref={input} aria-label="Anexar fotos" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={event => void upload(event)} /></label>
      <p className="financial-hint">JPG, PNG ou WEBP. Até 10 MB por foto.</p>
      <div className="photo-grid">{photos.map(photo => <article key={photo.id} className="photo-card">
        {photo.url ? <img src={photo.url} alt={photo.file_name} /> : <div className="photo-placeholder">FOTO</div>}
        <strong title={photo.file_name}>{photo.file_name}</strong>
        <div><button type="button" className="secondary" onClick={() => void download(photo)}>Baixar</button><button type="button" className="danger" disabled={busy} onClick={() => void remove(photo)}>Desativar</button></div>
      </article>)}</div>
      {canReadRegistration && <section aria-label="Fotos do pre-cadastro">
        <h4>Fotos do pre-cadastro</h4>
        <p className="financial-hint">Fotos originais vinculadas ao cadastro aprovado, preservadas no armazenamento privado.</p>
        <button type="button" className="secondary" disabled={registrationLoading} onClick={() => setRegistrationVersion(value => value + 1)}>Atualizar fotos do pre-cadastro</button>
        {registrationLoading && <p role="status">Carregando fotos do pre-cadastro...</p>}
        {registrationError && <p role="alert" className="error">{registrationError}</p>}
        <div className="photo-grid">{registrationPhotos.map((photo, index) => <article key={index} className="photo-card">
          <img src={photo.url} alt={photo.caption || photo.name} referrerPolicy="no-referrer" onError={() => setRegistrationError('Foto indisponivel ou link expirado. Atualize as fotos do pre-cadastro.')}/>
          <strong>{photo.caption || photo.name}</strong>
          <button type="button" className="secondary" onClick={() => void downloadRegistrationPhoto(photo)}>Baixar foto do pre-cadastro</button>
        </article>)}</div>
      </section>}
      {!photos.length && !registrationPhotos.length && !busy && !registrationLoading && !registrationError && <p className="empty-inline">Nenhuma foto anexada.</p>}
    </>}
    {busy && <p role="status" className="form-message">Enviando fotos…</p>}
    {message && <p role="alert" className="error">{message}</p>}
  </section>
}
