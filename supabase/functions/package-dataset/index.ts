import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders } from '../shared/cors.ts'

serve(async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    try {
        if (req.method !== 'POST') return new Response(null, { status: 405, headers: corsHeaders })
        const token = req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
        if (!token) return new Response(null, { status: 401, headers: corsHeaders })
        const url = Deno.env.get('SUPABASE_URL')!
        const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
        const supabaseClient = createClient(url, serviceKey)
        const internal = token === serviceKey
        const caller = internal ? supabaseClient : createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
            global: { headers: { Authorization: `Bearer ${token}` } },
        })
        let ownerId: string | undefined
        if (!internal) {
            const { data, error } = await caller.auth.getUser(token)
            if (error || !data.user) return new Response(null, { status: 401, headers: corsHeaders })
            ownerId = data.user.id
        }
        const { export_id } = await req.json()
        if (typeof export_id !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(export_id)) {
            return new Response(null, { status: 400, headers: corsHeaders })
        }

        // 1. Get export details
        const { data: exportData, error: exportError } = await caller
            .from('dataset_exports')
            .select('*')
            .eq('id', export_id)
            .single()

        if (exportError || !exportData || (!internal && exportData.company_id !== ownerId)) {
            return new Response(null, { status: 404, headers: corsHeaders })
        }

        // Validate the dataset project's owner even for jobs submitted to the internal queue.
        const { data: project } = await caller.from('projects').select('id')
            .eq('id', exportData.project_id).eq('company_id', exportData.company_id).maybeSingle()
        if (!project) return new Response(null, { status: 404, headers: corsHeaders })

        // 2. Update status to processing
        const { error: processingError } = await supabaseClient.from('dataset_exports')
            .update({ status: 'processing' }).eq('id', export_id)
            .eq('project_id', project.id).eq('company_id', exportData.company_id).select('id').single()
        if (processingError) throw processingError

        // 3. Fetch submissions via RPC
        const { data: submissions, error: submissionsError } = await caller.rpc(
            'get_export_data',
            { p_project_id: exportData.project_id }
        )

        if (submissionsError) {
            throw submissionsError
        }

        // 4. Transform data based on format
        let content = ''
        let contentType = ''
        let fileName = `${export_id}.${exportData.format}`

        if (exportData.format === 'json') {
            content = JSON.stringify(submissions, null, 2)
            contentType = 'application/json'
        } else if (exportData.format === 'csv') {
            // Very basic CSV conversion
            if (submissions.length > 0) {
                const headers = Object.keys(submissions[0]).join(',')
                const rows = submissions.map(row =>
                    Object.values(row).map(val =>
                        typeof val === 'object' ? `"${JSON.stringify(val).replace(/"/g, '""')}"` : `"${val}"`
                    ).join(',')
                ).join('\n')
                content = `${headers}\n${rows}`
            }
            contentType = 'text/csv'
        } else {
            throw new Error(`Unsupported format: ${exportData.format}`)
        }

        // 5. Upload to Storage
        const filePath = `${exportData.company_id}/${fileName}`
        const { error: uploadError } = await supabaseClient.storage
            .from('datasets')
            .upload(filePath, content, {
                contentType,
                upsert: true
            })

        if (uploadError) {
            throw uploadError
        }

        // 6. Get signed URL (valid for 7 days)
        const { data: signedUrlData, error: signedUrlError } = await supabaseClient.storage
            .from('datasets')
            .createSignedUrl(filePath, 60 * 60 * 24 * 7)

        if (signedUrlError) {
            throw signedUrlError
        }

        // 7. Update export record
        const { error: finalUpdateError } = await supabaseClient
            .from('dataset_exports')
            .update({
                status: 'ready',
                file_path: filePath,
                record_count: submissions.length,
                file_size_bytes: new TextEncoder().encode(content).byteLength,
                signed_url: signedUrlData.signedUrl,
                signed_url_expires_at: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString(),
                completed_at: new Date().toISOString()
            })
            .eq('id', export_id).eq('project_id', project.id).eq('company_id', exportData.company_id).select('id').single()

        if (finalUpdateError) {
            throw finalUpdateError
        }

        // 8. Update queue status
        await supabaseClient
            .from('export_queue')
            .update({ completed_at: new Date().toISOString() })
            .eq('export_id', export_id)

        return new Response(
            JSON.stringify({ success: true, message: 'Dataset packaged successfully', url: signedUrlData.signedUrl }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
        )

    } catch (error) {
        console.error(error)
        return new Response(
            JSON.stringify({ error: 'Dataset packaging failed' }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
        )
    }
})
