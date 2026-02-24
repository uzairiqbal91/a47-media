import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { VideoStudio } from '@/components/video/VideoStudio'
import type { VideoRecord } from '@/types/video'

export default async function VideoPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

type TabType = 'sources' | 'generated'

type ModalStep = 'language' | 'script' | 'avatar' | 'settings' | 'background' | 'voice' | 'generate'  // ADD 'generate'

interface Avatar {
  avatar_id: string
  avatar_name: string
  preview_image_url?: string
  preview_video_url?: string
}
interface Locale {
  locale: string
  locale_name: string
  language: string
  language_name: string
}
interface Voice {
  voice_id: string
  language: string
  gender: 'male' | 'female'
  name: string
  preview_audio: string
}

export default function LibraryPage() {
  const searchParams = useSearchParams()
  const initialTab = searchParams.get('tab') === 'generated' ? 'generated' : 'sources'

  const [activeTab, setActiveTab] = useState<TabType>(initialTab)
  const [loading, setLoading] = useState(true)

  // Sources (Articles) state
  const [articles, setArticles] = useState<any[]>([])
  const [articleSearch, setArticleSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [selectedRegion, setSelectedRegion] = useState('all')
  const [articleVisibleCount, setArticleVisibleCount] = useState(ITEMS_PER_PAGE)

  // Generated (History) state
  const [runs, setRuns] = useState<any[]>([])
  const [runSearch, setRunSearch] = useState('')
  const [runVisibleCount, setRunVisibleCount] = useState(ITEMS_PER_PAGE)

  // Avatar Modal state
  const [showModal, setShowModal] = useState(false)
  const [modalStep, setModalStep] = useState<ModalStep>('language')
  const [locales, setLocales] = useState<Locale[]>([])
  const [loadingLocales, setLoadingLocales] = useState(false)
  const [selectedLocale, setSelectedLocale] = useState<string | null>(null)
  const [localeError, setLocaleError] = useState<string | null>(null)
  const [localeSearchTerm, setLocaleSearchTerm] = useState('')
  //script
  const [script, setScript] = useState<string>('')
  const [loadingScript, setLoadingScript] = useState(false)
  const [scriptError, setScriptError] = useState<string | null>(null)
  const [scriptLimit, setScriptLimit] = useState(false)

  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(null)
  const [avatars, setAvatars] = useState<Avatar[]>([])
  const [loadingAvatars, setLoadingAvatars] = useState(false)
  const [selectedAvatar, setSelectedAvatar] = useState<string | null>(null)
  const [avatarError, setAvatarError] = useState<string | null>(null)

  const [selectedExpression, setSelectedExpression] = useState<'default' | 'happy'>('default')
  const [selectedTalkingStyle, setSelectedTalkingStyle] = useState<'stable' | 'expressive'>('stable')


  const [selectedBackground, setSelectedBackground] = useState<File | null>(null)
  const [backgroundPreview, setBackgroundPreview] = useState<string | null>(null)
  const [uploadingBackground, setUploadingBackground] = useState(false)
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null)
  const [backgroundError, setBackgroundError] = useState<string | null>(null)
  const [videos, setVideos] = useState<any[]>([])
  const [loadingVideos, setLoadingVideos] = useState(false)

  const [voices, setVoices] = useState<Voice[]>([])
  const [loadingVoices, setLoadingVoices] = useState(false)
  const [selectedVoice, setSelectedVoice] = useState<string | null>(null)
  const [selectedGender, setSelectedGender] = useState<'male' | 'female'>('male')
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const [playingAudio, setPlayingAudio] = useState<string | null>(null)

  const [generatingVideo, setGeneratingVideo] = useState(false)
  const [pollingVideo, setPollingVideo] = useState(false)             // waiting for completion

  const [openShareDropdown, setOpenShareDropdown] = useState<string | null>(null)

  const [videoGenerationError, setVideoGenerationError] = useState<string | null>(null)
  const [videoData, setVideoData] = useState<any>(null)
  const [selectedEmotion, setSelectedEmotion] = useState<string>('Excited')
  const [videoStatus, setVideoStatus] = useState<'pending' | 'processing' | 'completed' | 'failed' | null>(null)
  const [selectedAspectRatio, setSelectedAspectRatio] = useState<{ width: number; height: number }>({ width: 1920, height: 1080 })
  const [savingToDatabase, setSavingToDatabase] = useState(false)
  const [selectedPitch, setSelectedPitch] = useState<number>(5)
  const [selectedOffsetX, setSelectedOffsetX] = useState<number>(0)
  const [selectedOffsetY, setSelectedOffsetY] = useState<number>(0)
  

const [showYoutubeModal, setShowYoutubeModal] = useState(false)
const [youtubeUploadVideo, setYoutubeUploadVideo] = useState<any>(null) // the video to upload
const [youtubeForm, setYoutubeForm] = useState({
  title: '',
  description: '',
  privacy: 'private',
  tags: '',
})
const [uploadingToYoutube, setUploadingToYoutube] = useState(false)
const [youtubeUploadSuccess, setYoutubeUploadSuccess] = useState(false)


// In your LibraryPage (or wherever /dashboard/video routes to)
// Add this useEffect:

useEffect(() => {
  const code = searchParams.get("code");
  
  if (code) {
    const exchangeToken = async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) return;

      const response = await fetch("/api/youtube/access-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, user_id: user.id }),
      });

      if (response.ok) {
  window.history.replaceState({}, "", "/dashboard/library?tab=generated");
  setActiveTab('generated')

  const pendingRaw = sessionStorage.getItem('youtube_pending_video')
  if (pendingRaw) {
    const pendingVideo = JSON.parse(pendingRaw)
    sessionStorage.removeItem('youtube_pending_video')
    setYoutubeForm({
      title: pendingVideo.title || '',
      description: '',
      privacy: 'private',
      tags: '',
    })
    setYoutubeUploadVideo(pendingVideo)
    setShowYoutubeModal(true)
  }
} else {
  alert("YouTube auth failed. Try again.");
}
    };

    exchangeToken();
  }
}, []);


  useEffect(() => {
    const handleClickOutside = () => setOpenShareDropdown(null)
    if (openShareDropdown) {
      document.addEventListener('click', handleClickOutside)
      return () => document.removeEventListener('click', handleClickOutside)
    }
  }, [openShareDropdown])
  useEffect(() => {
    fetchData()

    // Re-fetch when page regains focus (user returns from another page)
    const handleFocus = () => {
      fetchData()
    }

    window.addEventListener('focus', handleFocus)

    return () => {
      window.removeEventListener('focus', handleFocus)
    }
  }, [])
  const aspectRatios = [
    { label: '16:9 (1920x1080)', width: 1920, height: 1080 },
    { label: '9:16 (1080x1920)', width: 1080, height: 1920 },
    { label: '1:1 (1080x1080)', width: 1080, height: 1080 },
    { label: '4:3 (1440x1080)', width: 1440, height: 1080 },
    { label: '21:9 (2560x1080)', width: 2560, height: 1080 },
  ]

  const fetchVideos = async () => {
    setLoadingVideos(true)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      const response = await fetch(`/api/videos?user_id=${user.id}`)
      const result = await response.json()
      if (result.data) setVideos(result.data)
    } catch (error) {
      console.error('Error fetching videos:', error)
    } finally {
      setLoadingVideos(false)
    }
  }
  const fetchData = async () => {
    const supabase = createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      setLoading(false)
      return
    }

    const [articlesResult, runsResult] = await Promise.all([
      supabase
        .from('news')
        .select('*')
        .order('date', { ascending: false }),
      supabase
        .from('runs')
        .select(`
          id,
          status,
          created_at,
          completed_at,
          news!runs_news_id_fkey (
            news_id,
            title,
            category
          ),
          lens_versions!runs_lens_version_id_fkey (
            id,
            lenses!lens_versions_lens_id_fkey (
              id,
              name
            )
          ),
          format_specs!runs_format_spec_id_fkey (
            id,
            spec_name,
            format
          ),
          content_outputs!content_outputs_run_id_fkey (
            id,
            status
          )
        `)
        .eq('publisher_id', user.id)
        .eq('status', 'completed')
        .not('content_outputs', 'is', null)
        .order('created_at', { ascending: false })
    ])

    if (articlesResult.data) setArticles(articlesResult.data)
    if (runsResult.data) setRuns(runsResult.data)

    setLoading(false)
  }

  // Fetch avatars from HeyGen API - FIXED
  const fetchAvatars = async () => {
    setLoadingAvatars(true)
    setAvatarError(null)
    try {
      const response = await fetch('/api/video-generation/heygen/avatars')
      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to fetch avatars')
      }

      const data = await response.json()
      console.log('Avatar data received:', data) // Debug log

      setAvatars(data.avatars || [])
    } catch (error) {
      console.error('Error fetching avatars:', error)
      setAvatarError(error instanceof Error ? error.message : 'Failed to load avatars')
      setAvatars([])
    } finally {
      setLoadingAvatars(false)
    }
  }
  const fetchLocales = async () => {
    setLoadingLocales(true)
    setLocaleError(null)
    try {
      const response = await fetch('/api/video-generation/heygen/languages')
      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to fetch languages')
      }

      const data = await response.json()
      console.log('Locales data received:', data)

      // Transform the data structure - the API returns { locales: [...] }
      const localesArray: Locale[] = []
      if (data.locales && Array.isArray(data.locales)) {
        data.locales.forEach((loc: any) => {
          localesArray.push({
            locale: loc.locale || loc.language_code, // Use locale if available, fallback to language_code
            locale_name: loc.value || loc.label,     // Display name
            language: loc.language,                   // Language name
            language_name: loc.language              // Same as language
          })
        })
      }

      setLocales(localesArray)
    } catch (error) {
      console.error('Error fetching locales:', error)
      setLocaleError(error instanceof Error ? error.message : 'Failed to load languages')
      setLocales([])
    } finally {
      setLoadingLocales(false)
    }
  }
  const fetchScript = async () => {
    if (!selectedArticleId) return

    setLoadingScript(true)
    setScriptError(null)

    try {
      // Find selected article
      const article = articles.find(a => a.news_id === selectedArticleId)
      if (!article) {
        throw new Error('Article not found')
      }

      // Resolve language (backend defaults to "english" if not provided)
      const selectedLocaleObj = locales.find(l => l.locale === selectedLocale)
      const languageName = selectedLocaleObj?.language?.toLowerCase() || 'english'

      // Clean article object (match backend flexibility)
      const cleanArticle = {
        header: article.header || article.title || '',
        detail: article.detail || article.content || article.summary || '',
        image: article.image || article.image_scrape_url || ''
      }

      const payload = {
        articles: [cleanArticle],
        limit: Boolean(scriptLimit), // ensure boolean
        language: languageName
      }

      const response = await fetch('/api/video-generation/heygen/script', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to generate script')
      }

      const scriptContent = await response.json()

      console.log('Script generated:', scriptContent)

      // Your backend already returns a cleaned string
      setScript(typeof scriptContent === 'string' ? scriptContent : '')

    } catch (error) {
      console.error('Error generating script:', error)
      setScriptError(error instanceof Error ? error.message : 'Failed to generate script')
      setScript('')
    } finally {
      setLoadingScript(false)
    }
  }

  // Handle Generate button click
  const handleGenerateClick = async (articleId: string) => {
    setSelectedArticleId(articleId)
    setShowModal(true)  // Changed from setShowAvatarModal
    setModalStep('language')  // ADD THIS - start with language
    setSelectedLocale(null)  // ADD THIS
    setSelectedAvatar(null)
    await fetchLocales()  // Changed from fetchAvatars
  }
  const handleLanguageNext = async () => {
    if (!selectedLocale) return
    setModalStep('script')  // Changed from 'avatar' to 'script'
    await fetchScript()     // Generate script
  }
  const handleScriptNext = async () => {
    if (!script) return
    setModalStep('avatar')
    await fetchAvatars()
  }
  const handleAvatarNext = () => {
    if (!selectedAvatar) return
    setModalStep('settings')
  }
  // ADD THIS NEW HANDLER:
  const handleSettingsNext = () => {
    setModalStep('background')
  }
  const handleBackgroundNext = async () => {
    setModalStep('voice')
    await fetchVoices(selectedGender) // Fetch voices with default gender
  }
  const handleVoiceNext = () => {
    if (!selectedVoice) return
    setModalStep('generate')
  }
  const handleBackgroundFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    // Validate file type
    if (!file.type.startsWith('image/')) {
      setBackgroundError('Please select an image file')
      return
    }

    // Validate file size (e.g., max 10MB)
    if (file.size > 10 * 1024 * 1024) {
      setBackgroundError('File size must be less than 10MB')
      return
    }

    setSelectedBackground(file)
    setBackgroundError(null)

    // Create preview
    const reader = new FileReader()
    reader.onloadend = () => {
      setBackgroundPreview(reader.result as string)
    }
    reader.readAsDataURL(file)
  }

  // ADD THIS BACKGROUND UPLOAD HANDLER:
  const uploadBackground = async () => {
    if (!selectedBackground) return

    setUploadingBackground(true)
    setBackgroundError(null)

    try {
      const formData = new FormData()
      formData.append('file', selectedBackground)

      const response = await fetch('/api/video-generation/heygen/upload-background', {
        method: 'POST',
        body: formData,
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to upload background')
      }

      const data = await response.json()
      console.log('Background uploaded:', data)

      // Assuming the API returns { url: 'uploaded_asset_url' }
      setBackgroundUrl(data.url || data.data?.url)

    } catch (error) {
      console.error('Error uploading background:', error)
      setBackgroundError(error instanceof Error ? error.message : 'Failed to upload background')
    } finally {
      setUploadingBackground(false)
    }
  }

  // ADD THIS VOICE FETCH HANDLER:
  const fetchVoices = async (gender: 'male' | 'female' = 'male') => {
    setLoadingVoices(true)
    setVoiceError(null)

    try {
      // Get the language from selected locale
      const selectedLocaleObj = locales.find(l => l.locale === selectedLocale)
      const languageName = selectedLocaleObj?.language?.toLowerCase() || 'english'

      const response = await fetch('/api/video-generation/heygen/voice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          language: languageName,
          gender: gender,
        }),
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to fetch voices')
      }

      const data = await response.json()
      console.log('Voices data received:', data)

      setVoices(Array.isArray(data) ? data : [])
    } catch (error) {
      console.error('Error fetching voices:', error)
      setVoiceError(error instanceof Error ? error.message : 'Failed to load voices')
      setVoices([])
    } finally {
      setLoadingVoices(false)
    }
  }

  // ADD THIS AUDIO PLAYER HANDLER:
  const playVoicePreview = (audioUrl: string, voiceId: string) => {
    if (!audioUrl) return

    // Stop any currently playing audio
    if (playingAudio) {
      setPlayingAudio(null)
    }

    const audio = new Audio(audioUrl)
    setPlayingAudio(voiceId)

    audio.onended = () => {
      setPlayingAudio(null)
    }

    audio.onerror = () => {
      setPlayingAudio(null)
      console.error('Failed to play audio preview')
    }

    audio.play()
  }
  // ADD THIS VIDEO GENERATION HANDLER:
  const generateVideo = async () => {
    console.log('generateVideo called')

    if (!selectedAvatar || !script || !selectedVoice || !selectedLocale) {
      setVideoGenerationError('Missing required parameters')
      return
    }

    setGeneratingVideo(true)
    setVideoGenerationError(null)

    try {
      const payload = {
        avatar: selectedAvatar,
        script: script,
        voice_id: selectedVoice,
        emotion: selectedEmotion,
        language: selectedLocale,
        talking_style: selectedTalkingStyle,
        expression: selectedExpression,
        background: backgroundUrl || undefined,
        background_type: backgroundUrl ? 'image' : 'video',
        width: selectedAspectRatio.width.toString(),
        height: selectedAspectRatio.height.toString(),
        pitch: selectedPitch.toString(),
        offset_x: selectedOffsetX.toString(),
        offset_y: selectedOffsetY.toString(),
      }

      const response = await fetch('/api/video-generation/heygen/generate-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to generate video')
      }

      const data = await response.json()
      console.log('Video generation response:', data)
      setVideoData(data)

      if (data.data?.video_id) {
        setGeneratingVideo(false)  // job submitted
        setPollingVideo(true)      // now waiting for completion
        await checkVideoStatus(data.data.video_id)
      }

    } catch (error) {
      console.error('Error generating video:', error)
      setVideoGenerationError(error instanceof Error ? error.message : 'Failed to generate video')
    } finally {
      setGeneratingVideo(false)
      setPollingVideo(false)
    }
  }

  // Add this new function to poll video status
  const checkVideoStatus = async (videoId: string) => {
    let attempts = 0
    const maxAttempts = 100 // ~5 minutes at 3s intervals

    while (attempts < maxAttempts) {
      try {
        const statusResponse = await fetch('/api/video-generation/heygen/poll-video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ video_id: videoId }),
        })

        if (!statusResponse.ok) {
          const errorData = await statusResponse.json()
          throw new Error(errorData.error || 'Failed to check video status')
        }

        const statusData = await statusResponse.json()
        console.log('Video status:', statusData)

        const currentStatus = statusData.data?.status || 'processing'
        setVideoStatus(currentStatus)

        setVideoData((prev: any) => ({
          ...prev,
          status: currentStatus,
          video_url: statusData.data?.video_url,
          thumbnail_url: statusData.data?.thumbnail_url,
        }))

        if (currentStatus === 'completed') {
          setPollingVideo(false)  // ← add this

          if (statusData.data?.video_url) {

            await saveVideoToDatabase(videoId, statusData.data.video_url)
          }
          break
        }

        if (currentStatus === 'failed') {
          setPollingVideo(false)  // ← add this

          setVideoGenerationError('Video generation failed')
          break
        }

        // Still processing — wait 3s then poll again
        await new Promise(resolve => setTimeout(resolve, 3000))
        attempts++

      } catch (error) {
        console.error('Polling error:', error)
        // Don't break on error — wait 5s and retry
        await new Promise(resolve => setTimeout(resolve, 5000))
        attempts++
      }
    }

    if (attempts >= maxAttempts) {
      setVideoGenerationError('Timed out after 5 minutes. Check video status manually.')
    }
  }
  // NEW FUNCTION - Save video to database
  // NEW FUNCTION - Save video to database
  const saveVideoToDatabase = async (videoId: string, videoUrl: string) => {
    setSavingToDatabase(true)
    try {
      const article = articles.find(a => a.news_id === selectedArticleId)
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('User not authenticated')

      const formData = new FormData()
      formData.append('video_url', videoUrl)
      formData.append('avatar', selectedAvatar || '')
      formData.append('platform', 'heygen')
      formData.append('title', article?.title || 'Generated Video')
      formData.append('user_id', user.id)
      formData.append('news_id', selectedArticleId || '')

      const response = await fetch('/api/videos', {
        method: 'POST',
        body: formData,
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to save video')
      }

      return await response.json()
    } catch (error) {
      console.error('Error saving video to database:', error)
    } finally {
      setSavingToDatabase(false)
    }
  }
  const handleProceedWithAvatar = () => {
    if (!selectedAvatar || !selectedArticleId || !selectedLocale || !script) return

    // Build URL with all parameters
    const params = new URLSearchParams({
      article: selectedArticleId,
      locale: selectedLocale,
      script: script,
      avatar: selectedAvatar,
      expression: selectedExpression,
      talking_style: selectedTalkingStyle,
    })

    // Add background URL if available
    if (backgroundUrl) {
      params.append('background', backgroundUrl)
    }

    // ADD THIS - Add voice if selected
    if (selectedVoice) {
      params.append('voice', selectedVoice)
    }

    window.location.href = `/dashboard/create?${params.toString()}`
  }
  const closeModal = () => {
    setShowModal(false)
    setModalStep('language')
    setSelectedArticleId(null)
    setSelectedLocale(null)
    setLocaleSearchTerm('')
    setScript('')
    setScriptLimit(false)
    setSelectedAvatar(null)
    setSelectedPitch(5)
    setAvatars([])
    setLocales([])
    setAvatarError(null)
    setLocaleError(null)
    setScriptError(null)
    setSelectedExpression('default')
    setSelectedTalkingStyle('stable')
    setSelectedBackground(null)
    setBackgroundPreview(null)
    setUploadingBackground(false)
    setBackgroundUrl(null)
    setBackgroundError(null)
    setVoices([])
    setLoadingVoices(false)
    setSelectedVoice(null)
    setSelectedGender('male')
    setVoiceError(null)
    setPlayingAudio(null)
    setSelectedAspectRatio({ width: 1920, height: 1080 })
    setSelectedOffsetX(0)
    setSelectedOffsetY(0)

    // ADD THESE:
    setGeneratingVideo(false)
    setVideoGenerationError(null)
    setVideoData(null)

    setSelectedEmotion('Excited')
    setVideoStatus(null)
  }
  // Article filters
  const categories = useMemo(() => {
    const cats = new Set(articles.map(a => a.category).filter(Boolean))
    return ['all', ...Array.from(cats)]
  }, [articles])

  const regions = useMemo(() => {
    const regs = new Set(articles.map(a => a['Geo region']).filter(Boolean))
    return ['all', ...Array.from(regs)]
  }, [articles])

  const filteredArticles = useMemo(() => {
    return articles.filter(article => {
      const matchesSearch = articleSearch === '' ||
        article.title?.toLowerCase().includes(articleSearch.toLowerCase()) ||
        article.summary?.toLowerCase().includes(articleSearch.toLowerCase())
      const matchesCategory = selectedCategory === 'all' || article.category === selectedCategory
      const matchesRegion = selectedRegion === 'all' || article['Geo region'] === selectedRegion
      return matchesSearch && matchesCategory && matchesRegion
    })
  }, [articles, articleSearch, selectedCategory, selectedRegion])

  const visibleArticles = filteredArticles.slice(0, articleVisibleCount)
  const hasMoreArticles = articleVisibleCount < filteredArticles.length

  // Run filters
  const filteredRuns = useMemo(() => {
    return runs.filter(run => {
      const article = run.news as any
      const matchesSearch = runSearch === '' ||
        article?.title?.toLowerCase().includes(runSearch.toLowerCase())
      return matchesSearch
    })
  }, [runs, runSearch])

  const visibleRuns = filteredRuns.slice(0, runVisibleCount)
  const hasMoreRuns = runVisibleCount < filteredRuns.length

  const getViralityBadge = (trendingVelocity: string | null): { level: string; color: string } => {
    if (!trendingVelocity) return { level: 'Low', color: 'bg-neutral-100 text-neutral-600' }
    const lower = trendingVelocity.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive'))
      return { level: 'High', color: 'bg-rose-100 text-rose-700' }
    if (lower.includes('medium') || lower.includes('moderate'))
      return { level: 'Medium', color: 'bg-amber-100 text-amber-700' }
    return { level: 'Low', color: 'bg-neutral-100 text-neutral-600' }
  }

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-7xl mx-auto">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-neutral-900 mb-2">Library</h1>
        <p className="text-neutral-600">Your source articles and generated content</p>
      </div>

      {/* Tab Switcher */}
      {/* Enhanced Tab Switcher - Replace your existing tab switcher div */}

      <div className="flex items-center gap-4 mb-6">
        {/* Tab Pills Container */}
        <div className="relative flex items-center bg-neutral-100/80 backdrop-blur-sm border border-neutral-200/60 rounded-2xl p-1.5 shadow-inner">

          {/* Sliding background indicator */}
          <div
            className={cn(
              'absolute top-1.5 bottom-1.5 rounded-xl bg-white shadow-md transition-all duration-300 ease-in-out border border-neutral-200/40',
              activeTab === 'sources'
                ? 'left-1.5 right-[calc(50%+0.375rem)]'
                : 'left-[calc(50%+0.375rem)] right-1.5'
            )}
          />

          {/* News Tab */}
          <button
            onClick={() => setActiveTab('sources')}
            className={cn(
              'relative z-10 flex items-center gap-2.5 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300',
              activeTab === 'sources'
                ? 'text-neutral-900'
                : 'text-neutral-500 hover:text-neutral-700'
            )}
          >
            {/* Icon */}
            <svg
              className={cn(
                'w-4 h-4 transition-colors duration-300',
                activeTab === 'sources' ? 'text-brand' : 'text-neutral-400'
              )}
              fill="none" viewBox="0 0 24 24" stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z" />
            </svg>

            <span>News</span>

            {/* Count badge */}
            <span className={cn(
              'inline-flex items-center justify-center min-w-[1.475rem] h-[1.375rem] px-1.5 rounded-full text-xs font-bold transition-all duration-300',
              activeTab === 'sources'
                ? 'bg-brand text-white shadow-sm'
                : 'bg-neutral-200 text-neutral-500'
            )}>
              {articles.length}
            </span>
          </button>

          {/* Saved Videos Tab */}
          <button
            onClick={() => {
              setActiveTab('generated')
              fetchVideos()
            }} className={cn(
              'relative z-10 flex items-center gap-2.5 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-300',
              activeTab === 'generated'
                ? 'text-neutral-900'
                : 'text-neutral-500 hover:text-neutral-700'
            )}
          >
            {/* Icon */}
            <svg
              className={cn(
                'w-4 h-4 transition-colors duration-300',
                activeTab === 'generated' ? 'text-brand' : 'text-neutral-400'
              )}
              fill="none" viewBox="0 0 24 24" stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M15 10l4.553-2.069A1 1 0 0121 8.87v6.26a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
            </svg>

            <span>Saved Videos</span>

            {/* Count badge */}
            <span className={cn(
              'inline-flex items-center justify-center min-w-[1.375rem] h-[1.375rem] px-1.5 rounded-full text-xs font-bold transition-all duration-300',
              activeTab === 'generated'
                ? 'bg-brand text-white shadow-sm'
                : 'bg-neutral-200 text-neutral-500'
            )}>
            </span>
          </button>
        </div>

        {/* Active tab subtitle — subtle contextual hint */}
        <p className="hidden sm:block text-xs text-neutral-400 font-medium">
          {activeTab === 'sources'
            ? 'Browse trending news to generate from'
            : 'Your AI-generated video library'}
        </p>
      </div>
      {/* Sources Tab */}
      {activeTab === 'sources' && (
        <>
          {/* Search and Filters */}
          <div className="glass-card rounded-2xl p-6 mb-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-1">
                <label className="block text-sm font-medium text-neutral-700 mb-2">Search</label>
                <div className="relative">
                  <input
                    type="text"
                    value={articleSearch}
                    onChange={(e) => {
                      setArticleSearch(e.target.value)
                      setArticleVisibleCount(ITEMS_PER_PAGE)
                    }}
                    placeholder="Search articles..."
                    className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 pl-10 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
                  />
                  <svg className="w-5 h-5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-neutral-700 mb-2">Category</label>
                <select
                  value={selectedCategory}
                  onChange={(e) => {
                    setSelectedCategory(e.target.value)
                    setArticleVisibleCount(ITEMS_PER_PAGE)
                  }}
                  className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
                >
                  {categories.map(cat => (
                    <option key={cat} value={cat}>
                      {cat === 'all' ? 'All Categories' : cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-neutral-700 mb-2">Region</label>
                <select
                  value={selectedRegion}
                  onChange={(e) => {
                    setSelectedRegion(e.target.value)
                    setArticleVisibleCount(ITEMS_PER_PAGE)
                  }}
                  className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
                >
                  {regions.map(reg => (
                    <option key={reg} value={reg}>
                      {reg === 'all' ? 'All Regions' : reg}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-4 pt-4 border-t border-neutral-200">
              <p className="text-sm text-neutral-600">
                Showing <span className="font-semibold text-neutral-900">{visibleArticles.length}</span> of {filteredArticles.length} articles
              </p>
            </div>
          </div>

          {/* Articles Grid */}
          {filteredArticles.length === 0 ? (
            <div className="glass-card rounded-2xl p-12 text-center">
              <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <p className="text-neutral-600 text-lg mb-2">No articles found</p>
              <p className="text-neutral-500 text-sm">Try adjusting your search or filters</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {visibleArticles.map((article) => {
                  const { level: viralityLevel, color: viralityColor } = getViralityBadge(article.trending_velocity)

                  return (
                    <div
                      key={article.news_id}
                      className="glass-card rounded-2xl shadow-sm card-lift border-glow-hover group flex flex-col overflow-hidden"
                    >
                      <Link href={`/dashboard/articles/${article.news_id}?from=video`}

                        className="block">
                        <div className="relative w-full h-40 bg-neutral-100">
                          {article.image_scrape_url ? (
                            <img
                              src={article.image_scrape_url}
                              alt={article.title}
                              className="w-full h-full object-cover"
                              onError={(e) => {
                                e.currentTarget.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="400" height="300"%3E%3Crect fill="%23f3f4f6" width="400" height="300"/%3E%3Ctext fill="%239ca3af" font-family="sans-serif" font-size="18" x="50%25" y="50%25" text-anchor="middle" dominant-baseline="middle"%3ENo Image%3C/text%3E%3C/svg%3E'
                              }}
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <svg className="w-12 h-12 text-neutral-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                              </svg>
                            </div>
                          )}
                        </div>
                      </Link>

                      <div className="p-5 flex flex-col flex-1">
                        <Link href={`/dashboard/articles/${article.news_id}?from=library&tab=sources`} className="block">
                          <div className="flex items-start justify-between mb-2">
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-brand/10 text-brand">
                              {article.category || 'News'}
                            </span>
                            {article['Geo region'] && (
                              <span className="text-xs text-neutral-500">
                                {article['Geo region']}
                              </span>
                            )}
                          </div>

                          <h3 className="text-base font-semibold text-neutral-900 mb-3 line-clamp-2 group-hover:text-brand transition-colors">
                            {article.title}
                          </h3>

                          <div className="flex items-center justify-between pt-3 border-t border-neutral-100">
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${viralityColor}`}>
                              {viralityLevel}
                            </span>
                            <span className="text-xs text-neutral-500">
                              {new Date(article.date || article.created_at).toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric'
                              })}
                            </span>
                          </div>
                        </Link>

                        <button
                          onClick={() => handleGenerateClick(article.news_id)}
                          className="mt-4 w-full bg-brand text-white rounded-lg px-4 py-2.5 text-sm font-semibold hover:bg-brand/90 transition-colors flex items-center justify-center gap-2 shadow-sm hover:shadow-md"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                          </svg>
                          Generate
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>

              {hasMoreArticles && (
                <div className="flex justify-center mt-8">
                  <button
                    onClick={() => setArticleVisibleCount(prev => prev + ITEMS_PER_PAGE)}
                    className="glass-card hover:bg-white/80 rounded-xl px-8 py-3 text-sm font-medium text-neutral-700 hover:text-brand transition-smooth shadow-sm flex items-center gap-2"
                  >
                    Load More
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* Generated Tab */}
      {/* Generated Tab */}
      {activeTab === 'generated' && (
        <>
          {loadingVideos ? (
            <div className="flex items-center justify-center h-64">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
            </div>
          ) : videos.length === 0 ? (
            <div className="glass-card rounded-2xl p-12 text-center">
              <svg className="w-16 h-16 text-neutral-300 mx-auto mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.069A1 1 0 0121 8.87v6.26a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              <h3 className="text-xl font-semibold text-neutral-900 mb-2">No saved videos yet</h3>
              <p className="text-neutral-600">Generate a video from a news article to see it here</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {videos.map((video) => (
                <div key={video.id} className="glass-card rounded-2xl overflow-hidden shadow-sm card-lift border-glow-hover flex flex-col">
                  <div className="relative w-full bg-black" style={{ aspectRatio: '16/9' }}>
                    <video
                      src={video.video_url}
                      controls
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="p-5 flex flex-col flex-1">
                    <h3 className="text-sm font-semibold text-neutral-900 line-clamp-2 mb-2">
                      {video.title}
                    </h3>
                    <div className="flex items-center justify-between mt-auto pt-3 border-t border-neutral-100">
                      <span className="text-xs text-neutral-500 capitalize">{video.platform}</span>
                      <span className="text-xs text-neutral-500">
                        {new Date(video.created_at).toLocaleDateString('en-US', {
                          month: 'short', day: 'numeric', year: 'numeric'
                        })}
                      </span>
                      {/* Share Dropdown */}
                      <div className="relative">
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            setOpenShareDropdown(openShareDropdown === video.id ? null : video.id)
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-lg text-xs font-medium transition-colors"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                          </svg>
                          Share
                        </button>

                        {openShareDropdown === video.id && (
                          <div className="absolute bottom-full right-0 mb-2 w-48 bg-white rounded-xl shadow-xl border border-neutral-200 overflow-hidden z-10">
                            <div className="p-2">
                              <p className="text-xs text-neutral-400 font-medium px-2 py-1 mb-1">Share to</p>
                              <a
                          onClick={async () => {
  setOpenShareDropdown(null)
  
  sessionStorage.setItem('youtube_pending_video', JSON.stringify({
    video_s3_url: video.video_url,
    title: video.title,
    id: video.id,
  }))

  const res = await fetch('/api/youtube')
  const data = await res.json()
  if (data.auth_url) {
    window.location.href = data.auth_url
  }
}}
                                className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-red-50 transition-colors group w-full text-left"
                              >
                                <svg className="w-5 h-5 text-[#FF0000]" viewBox="0 0 24 24" fill="currentColor">
                                  <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                                </svg>
                                <span className="text-sm font-medium text-neutral-700 group-hover:text-[#FF0000] transition-colors">YouTube</span>
                              </a>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Avatar Selection Modal */}

      {/* Avatar Selection Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col">
            {/* Modal Header */}
            <div className="p-6 border-b border-neutral-200">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-2xl font-bold text-neutral-900">
                    {modalStep === 'language' ? 'Select Language'
                      : modalStep === 'script' ? 'Generate Script'
                        : modalStep === 'avatar' ? 'Select Avatar'
                          : modalStep === 'settings' ? 'Configure Settings'
                            : modalStep === 'background' ? 'Upload Background'
                              : modalStep === 'voice' ? 'Select Voice'
                                : 'Generate Video'}
                  </h2>
                  <p className="text-sm text-neutral-600 mt-1">
                    {modalStep === 'language'
                      ? 'Choose the language for your video content'
                      : modalStep === 'script'
                        ? 'AI-generated news script for your video'
                        : modalStep === 'avatar'
                          ? 'Choose an avatar for your video content'
                          : modalStep === 'settings'
                            ? 'Customize expression and talking style'
                            : modalStep === 'background'
                              ? 'Add a custom background for your video (optional)'
                              : modalStep === 'voice'
                                ? 'Choose a voice for your avatar'
                                : 'Review and generate your video'}
                  </p>
                  {/* Step indicator */}
                  {/* Step indicator */}
                  {/* Step indicator */}
                  {/* Step indicator */}
                  {/* Step indicator */}
                  {/* Step indicator */}
                  <div className="flex items-center gap-2 mt-3 overflow-x-auto pb-2">
                    <div className={cn(
                      "px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap",
                      modalStep === 'language' ? 'bg-brand text-white' : 'bg-neutral-200 text-neutral-600'
                    )}>
                      1. Language
                    </div>
                    <svg className="w-4 h-4 text-neutral-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                    <div className={cn(
                      "px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap",
                      modalStep === 'script' ? 'bg-brand text-white' : 'bg-neutral-200 text-neutral-600'
                    )}>
                      2. Script
                    </div>
                    <svg className="w-4 h-4 text-neutral-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                    <div className={cn(
                      "px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap",
                      modalStep === 'avatar' ? 'bg-brand text-white' : 'bg-neutral-200 text-neutral-600'
                    )}>
                      3. Avatar
                    </div>
                    <svg className="w-4 h-4 text-neutral-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                    <div className={cn(
                      "px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap",
                      modalStep === 'settings' ? 'bg-brand text-white' : 'bg-neutral-200 text-neutral-600'
                    )}>
                      4. Settings
                    </div>
                    <svg className="w-4 h-4 text-neutral-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                    <div className={cn(
                      "px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap",
                      modalStep === 'background' ? 'bg-brand text-white' : 'bg-neutral-200 text-neutral-600'
                    )}>
                      5. Background
                    </div>
                    <svg className="w-4 h-4 text-neutral-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                    <div className={cn(
                      "px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap",
                      modalStep === 'voice' ? 'bg-brand text-white' : 'bg-neutral-200 text-neutral-600'
                    )}>
                      6. Voice
                    </div>
                    <svg className="w-4 h-4 text-neutral-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                    <div className={cn(
                      "px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap",
                      modalStep === 'generate' ? 'bg-brand text-white' : 'bg-neutral-200 text-neutral-600'
                    )}>
                      7. Generate
                    </div>
                  </div>
                </div>
                <button
                  onClick={closeModal}
                  className="p-2 hover:bg-neutral-100 rounded-lg transition-colors"
                >
                  <svg className="w-6 h-6 text-neutral-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Modal Content */}
            <div className="flex-1 overflow-y-auto p-6">
              {/* LANGUAGE STEP */}
              {modalStep === 'language' && (
                <>
                  {/* Search bar for languages */}
                  <div className="mb-4">
                    <div className="relative">
                      <input
                        type="text"
                        value={localeSearchTerm}
                        onChange={(e) => setLocaleSearchTerm(e.target.value)}
                        placeholder="Search languages..."
                        className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 pl-10 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                      />
                      <svg className="w-5 h-5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                      </svg>
                    </div>
                  </div>

                  {loadingLocales ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand mb-4"></div>
                      <p className="text-neutral-600">Loading languages...</p>
                    </div>
                  ) : localeError ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <svg className="w-16 h-16 text-red-300 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <p className="text-red-600 text-lg mb-2">Error loading languages</p>
                      <p className="text-neutral-500 text-sm mb-4">{localeError}</p>
                      <button
                        onClick={fetchLocales}
                        className="px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand/90 transition-colors"
                      >
                        Try Again
                      </button>
                    </div>
                  ) : locales.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <svg className="w-16 h-16 text-neutral-300 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 016.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129" />
                      </svg>
                      <p className="text-neutral-600 text-lg">No languages available</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[400px] overflow-y-auto">
                      {locales
                        .filter(locale =>
                          localeSearchTerm === '' ||
                          locale.locale_name.toLowerCase().includes(localeSearchTerm.toLowerCase()) ||
                          locale.language_name.toLowerCase().includes(localeSearchTerm.toLowerCase())
                        )
                        .map((locale) => (
                          <button
                            key={locale.locale}
                            onClick={() => setSelectedLocale(locale.locale)}
                            className={cn(
                              'p-4 rounded-xl border-2 transition-all text-left hover:shadow-md',
                              selectedLocale === locale.locale
                                ? 'border-brand bg-brand/5 shadow-lg ring-2 ring-brand/20'
                                : 'border-neutral-200 hover:border-brand/50'
                            )}
                          >
                            <div className="flex items-center justify-between">
                              <div>
                                <p className="font-semibold text-neutral-900">{locale.locale_name}</p>
                                <p className="text-sm text-neutral-600">{locale.language_name}</p>
                              </div>
                              {selectedLocale === locale.locale && (
                                <div className="w-6 h-6 bg-brand rounded-full flex items-center justify-center flex-shrink-0">
                                  <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                  </svg>
                                </div>
                              )}
                            </div>
                          </button>
                        ))}
                    </div>
                  )}
                </>
              )}
              {/* SCRIPT STEP */}
              {modalStep === 'script' && (
                <>
                  {loadingScript ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand mb-4"></div>
                      <p className="text-neutral-600">Generating script...</p>
                    </div>
                  ) : scriptError ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <svg className="w-16 h-16 text-red-300 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <p className="text-red-600 text-lg mb-2">Error generating script</p>
                      <p className="text-neutral-500 text-sm mb-4">{scriptError}</p>
                      <button
                        onClick={fetchScript}
                        className="px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand/90 transition-colors"
                      >
                        Try Again
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Script length toggle */}
                      <div className="flex items-center justify-between p-4 bg-neutral-50 rounded-xl">
                        <div>
                          <p className="font-medium text-neutral-900">Short Script (700 characters)</p>
                          <p className="text-sm text-neutral-600">Generate a concise version</p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer">
                          <input
                            type="checkbox"
                            checked={scriptLimit}
                            onChange={(e) => {
                              setScriptLimit(e.target.checked)
                              fetchScript()
                            }}
                            className="sr-only peer"
                          />
                          <div className="w-11 h-6 bg-neutral-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-brand/20 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-neutral-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-brand"></div>
                        </label>
                      </div>

                      {/* EDITABLE Script display - REPLACE THIS SECTION */}
                      <div className="border-2 border-neutral-200 rounded-xl p-6 bg-white">
                        <div className="flex items-center justify-between mb-3">
                          <h3 className="font-semibold text-neutral-900">Generated Script (Editable)</h3>
                          <button
                            onClick={() => {
                              navigator.clipboard.writeText(script)
                            }}
                            className="text-sm text-brand hover:text-brand/80 flex items-center gap-1"
                          >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                            </svg>
                            Copy
                          </button>
                        </div>

                        {/* EDITABLE TEXTAREA */}
                        <textarea
                          value={script}
                          onChange={(e) => setScript(e.target.value)}
                          className="w-full min-h-[200px] p-4 border-2 border-neutral-200 rounded-lg focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 resize-y font-sans text-neutral-700 leading-relaxed"
                          placeholder="Your script will appear here..."
                        />

                        <div className="mt-4 pt-4 border-t border-neutral-100 flex items-center justify-between">
                          <p className="text-xs text-neutral-500">
                            {script.length} characters • {script.split(' ').length} words
                          </p>

                          {/* Optional: Add a reset button */}
                          <button
                            onClick={fetchScript}
                            disabled={loadingScript}
                            className="text-xs text-neutral-600 hover:text-brand flex items-center gap-1"
                          >
                            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                            </svg>
                            Reset to AI generated
                          </button>
                        </div>
                      </div>

                      {/* Regenerate button */}
                      <button
                        onClick={fetchScript}
                        disabled={loadingScript}
                        className="w-full px-4 py-2.5 border-2 border-neutral-200 text-neutral-700 rounded-xl hover:border-brand hover:text-brand transition-colors flex items-center justify-center gap-2 font-medium"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                        Regenerate Script
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* AVATAR STEP */}
              {modalStep === 'avatar' && (
                <>
                  {loadingAvatars ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand mb-4"></div>
                      <p className="text-neutral-600">Loading avatars...</p>
                    </div>
                  ) : avatarError ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <svg className="w-16 h-16 text-red-300 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <p className="text-red-600 text-lg mb-2">Error loading avatars</p>
                      <p className="text-neutral-500 text-sm mb-4">{avatarError}</p>
                      <button
                        onClick={fetchAvatars}
                        className="px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand/90 transition-colors"
                      >
                        Try Again
                      </button>
                    </div>
                  ) : avatars.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <svg className="w-16 h-16 text-neutral-300 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <p className="text-neutral-600 text-lg">No avatars available</p>
                      <p className="text-neutral-500 text-sm">Please check your HeyGen API configuration</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                      {avatars.map((avatar) => (
                        <button
                          key={avatar.avatar_id}
                          onClick={() => setSelectedAvatar(avatar.avatar_id)}
                          className={cn(
                            'relative rounded-xl overflow-hidden border-2 transition-all hover:shadow-lg',
                            selectedAvatar === avatar.avatar_id
                              ? 'border-brand shadow-lg ring-2 ring-brand/20'
                              : 'border-neutral-200 hover:border-brand/50'
                          )}
                        >
                          <div className="aspect-square bg-neutral-100">
                            {avatar.preview_image_url ? (
                              <img
                                src={avatar.preview_image_url}
                                alt={avatar.avatar_name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center">
                                <svg className="w-12 h-12 text-neutral-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                                </svg>
                              </div>
                            )}
                          </div>
                          <div className="p-2 bg-white">
                            <p className="text-sm font-medium text-neutral-900 truncate">
                              {avatar.avatar_name}
                            </p>
                          </div>
                          {selectedAvatar === avatar.avatar_id && (
                            <div className="absolute top-2 right-2 w-6 h-6 bg-brand rounded-full flex items-center justify-center">
                              <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                              </svg>
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}


              {/* ADD THIS NEW SETTINGS STEP */}
              {modalStep === 'settings' && (
                <div className="space-y-6">
                  {/* Selected Avatar Preview */}
                  <div className="bg-neutral-50 rounded-xl p-4">
                    <p className="text-sm font-medium text-neutral-700 mb-3">Selected Avatar</p>
                    <div className="flex items-center gap-4">
                      {(() => {
                        const avatar = avatars.find(a => a.avatar_id === selectedAvatar)
                        return avatar ? (
                          <>
                            <div className="w-20 h-20 rounded-lg overflow-hidden bg-neutral-100">
                              {avatar.preview_image_url ? (
                                <img
                                  src={avatar.preview_image_url}
                                  alt={avatar.avatar_name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center">
                                  <svg className="w-8 h-8 text-neutral-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                                  </svg>
                                </div>
                              )}
                            </div>
                            <div>
                              <p className="font-semibold text-neutral-900">{avatar.avatar_name}</p>
                              <p className="text-sm text-neutral-500">Avatar ID: {avatar.avatar_id}</p>
                            </div>
                          </>
                        ) : null
                      })()}
                    </div>
                  </div>

                  {/* Settings Configuration */}
                  <div className="space-y-4">
                    {/* Aspect Ratio Selection */}
                    {/* Aspect Ratio Selection */}
                    <div>
                      <label className="block text-sm font-medium text-neutral-700 mb-2">
                        Aspect Ratio
                        <span className="ml-2 text-neutral-500 font-normal">Video dimensions</span>
                      </label>

                      {/* Visual Preview with Avatar */}
                      <div className="mb-4 bg-neutral-100 rounded-xl p-6 flex items-center justify-center">
                        <div className="relative flex items-center justify-center">
                          {/* Preview Box */}
                          <div
                            className="bg-neutral-900 rounded-lg border-2 border-brand shadow-lg overflow-hidden transition-all duration-300 relative"
                            style={{
                              width: selectedAspectRatio.width > selectedAspectRatio.height
                                ? '280px'
                                : selectedAspectRatio.width === selectedAspectRatio.height
                                  ? '200px'
                                  : '140px',
                              height: selectedAspectRatio.height > selectedAspectRatio.width
                                ? '280px'
                                : selectedAspectRatio.width === selectedAspectRatio.height
                                  ? '200px'
                                  : '140px',
                            }}
                          >
                            {/* Avatar Preview */}
                            {(() => {
                              const avatar = avatars.find(a => a.avatar_id === selectedAvatar)
                              return avatar?.preview_image_url ? (
                                <img
                                  src={avatar.preview_image_url}
                                  alt={avatar.avatar_name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-neutral-800 to-neutral-900">
                                  <svg className="w-16 h-16 text-neutral-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                                  </svg>
                                </div>
                              )
                            })()}

                            {/* Overlay with dimensions */}
                            <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent p-3">
                              <p className="text-white font-bold text-sm text-center">
                                {selectedAspectRatio.width} × {selectedAspectRatio.height}
                              </p>
                              <p className="text-white/70 text-xs text-center">
                                {aspectRatios.find(r => r.width === selectedAspectRatio.width && r.height === selectedAspectRatio.height)?.label.split(' ')[0]}
                              </p>
                            </div>
                          </div>

                          {/* Decorative Corner Markers */}
                          <div className="absolute -top-1 -left-1 w-4 h-4 border-t-2 border-l-2 border-brand rounded-tl"></div>
                          <div className="absolute -top-1 -right-1 w-4 h-4 border-t-2 border-r-2 border-brand rounded-tr"></div>
                          <div className="absolute -bottom-1 -left-1 w-4 h-4 border-b-2 border-l-2 border-brand rounded-bl"></div>
                          <div className="absolute -bottom-1 -right-1 w-4 h-4 border-b-2 border-r-2 border-brand rounded-br"></div>
                        </div>
                      </div>

                      {/* Selection Grid */}
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                        {aspectRatios.map((ratio) => (
                          <button
                            key={`${ratio.width}x${ratio.height}`}
                            onClick={() => setSelectedAspectRatio({ width: ratio.width, height: ratio.height })}
                            className={cn(
                              'p-3 rounded-xl border-2 transition-all text-center group',
                              selectedAspectRatio.width === ratio.width && selectedAspectRatio.height === ratio.height
                                ? 'border-brand bg-brand/10 text-brand'
                                : 'border-neutral-200 text-neutral-600 hover:border-brand/50'
                            )}
                          >
                            {/* <div className="bg-white rounded-lg p-4">
  <p className="text-xs text-neutral-500 mb-1">Voice Pitch</p>
  <p className="font-semibold text-neutral-900">{selectedPitch}/10</p>
</div> */}
                            {/* Mini preview in button */}
                            <div className="flex items-center justify-center mb-2">
                              <div
                                className={cn(
                                  "border transition-colors",
                                  selectedAspectRatio.width === ratio.width && selectedAspectRatio.height === ratio.height
                                    ? 'border-brand bg-brand/20'
                                    : 'border-neutral-300 bg-neutral-100 group-hover:border-brand/50'
                                )}
                                style={{
                                  width: ratio.width > ratio.height ? '32px' : ratio.width === ratio.height ? '24px' : '16px',
                                  height: ratio.height > ratio.width ? '32px' : ratio.width === ratio.height ? '24px' : '16px',
                                }}
                              />
                            </div>
                            <p className="font-semibold text-sm">{ratio.label.split(' ')[0]}</p>
                            <p className="text-xs text-neutral-500 mt-1">{ratio.width} × {ratio.height}</p>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Expression Dropdown */}
                    <div>
                      <label className="block text-sm font-medium text-neutral-700 mb-2">
                        Expression
                        <span className="ml-2 text-neutral-500 font-normal">How the avatar looks</span>
                      </label>
                      <select
                        value={selectedExpression}
                        onChange={(e) => setSelectedExpression(e.target.value as 'default' | 'happy')}
                        className="w-full bg-white border-2 border-neutral-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
                      >
                        <option value="default">Default - Neutral expression</option>
                        <option value="happy">Happy - Cheerful expression</option>
                      </select>
                    </div>

                    {/* Talking Style Dropdown */}
                    <div>
                      <label className="block text-sm font-medium text-neutral-700 mb-2">
                        Talking Style
                        <span className="ml-2 text-neutral-500 font-normal">Voice delivery style</span>
                      </label>
                      <select
                        value={selectedTalkingStyle}
                        onChange={(e) => setSelectedTalkingStyle(e.target.value as 'stable' | 'expressive')}
                        className="w-full bg-white border-2 border-neutral-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
                      >
                        <option value="stable">Stable - Consistent and calm tone</option>
                        <option value="expressive">Expressive - Dynamic and animated tone</option>
                      </select>
                    </div>
                    {/* Pitch Control */}
                    <div>
                      <label className="block text-sm font-medium text-neutral-700 mb-2">
                        Voice Pitch
                        <span className="ml-2 text-neutral-500 font-normal">Adjust voice tone (1-10)</span>
                      </label>
                      <div className="space-y-3">
                        {/* Slider and Input Combined */}
                        <div className="flex items-center gap-4">
                          {/* Slider */}
                          <div className="flex-1">
                            <input
                              type="range"
                              min="1"
                              max="10"
                              step="1"
                              value={selectedPitch}
                              onChange={(e) => setSelectedPitch(Number(e.target.value))}
                              className="w-full h-2 bg-neutral-200 rounded-lg appearance-none cursor-pointer accent-brand"
                              style={{
                                background: `linear-gradient(to right, rgb(var(--brand)) 0%, rgb(var(--brand)) ${((selectedPitch - 1) / 9) * 100}%, #e5e7eb ${((selectedPitch - 1) / 9) * 100}%, #e5e7eb 100%)`
                              }}
                            />
                          </div>

                          {/* Editable Input */}
                          <div className="relative">
                            <input
                              type="number"
                              min="1"
                              max="10"
                              value={selectedPitch}
                              onChange={(e) => {
                                const value = Number(e.target.value)
                                if (value >= 1 && value <= 10) {
                                  setSelectedPitch(value)
                                } else if (e.target.value === '') {
                                  setSelectedPitch(1)
                                }
                              }}
                              onBlur={(e) => {
                                const value = Number(e.target.value)
                                if (value < 1) setSelectedPitch(1)
                                if (value > 10) setSelectedPitch(10)
                              }}
                              className="w-20 bg-white border-2 border-neutral-200 rounded-xl px-3 py-2 text-center text-lg font-bold text-brand focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                            />
                            <div className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-xs text-neutral-500 whitespace-nowrap">
                              / 10
                            </div>
                          </div>
                        </div>

                        {/* Description */}
                        <div className="flex items-center justify-between pt-2">
                          <div className="text-sm">
                            <p className="text-neutral-900 font-medium">
                              {selectedPitch <= 3 ? 'Lower Pitch' : selectedPitch <= 7 ? 'Normal Pitch' : 'Higher Pitch'}
                            </p>
                            <p className="text-neutral-500 text-xs">
                              {selectedPitch <= 3 ? 'Deeper, more serious tone' : selectedPitch <= 7 ? 'Natural voice tone' : 'Brighter, more energetic tone'}
                            </p>
                          </div>

                          {/* Quick Presets */}
                          <div className="flex gap-2">
                            <button
                              onClick={() => setSelectedPitch(3)}
                              className={cn(
                                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                                selectedPitch === 3
                                  ? "bg-brand text-white"
                                  : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                              )}
                            >
                              Low
                            </button>
                            <button
                              onClick={() => setSelectedPitch(5)}
                              className={cn(
                                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                                selectedPitch === 5
                                  ? "bg-brand text-white"
                                  : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                              )}
                            >
                              Normal
                            </button>
                            <button
                              onClick={() => setSelectedPitch(8)}
                              className={cn(
                                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                                selectedPitch === 8
                                  ? "bg-brand text-white"
                                  : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                              )}
                            >
                              High
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                    {/* Offset X Control */}
                    <div>
                      <label className="block text-sm font-medium text-neutral-700 mb-2">
                        Offset X
                        <span className="ml-2 text-neutral-500 font-normal">Horizontal position (-1.00 to 1.00)</span>
                      </label>
                      <div className="space-y-3">
                        <div className="flex items-center gap-4">
                          <div className="flex-1">
                            <input
                              type="range"
                              min="-1"
                              max="1"
                              step="0.01"
                              value={selectedOffsetX}
                              onChange={(e) => setSelectedOffsetX(Number(e.target.value))}
                              className="w-full h-2 bg-neutral-200 rounded-lg appearance-none cursor-pointer accent-brand"
                              style={{
                                background: selectedOffsetX >= 0
                                  ? `linear-gradient(to right, 
          #e5e7eb 0%, 
          #e5e7eb 50%, 
          #60a5fa 50%, 
          #60a5fa ${50 + (selectedOffsetX * 50)}%, 
          #e5e7eb ${50 + (selectedOffsetX * 50)}%, 
          #e5e7eb 100%)`
                                  : `linear-gradient(to right, 
          #e5e7eb 0%, 
          #e5e7eb ${50 + (selectedOffsetX * 50)}%, 
          #60a5fa ${50 + (selectedOffsetX * 50)}%, 
          #60a5fa 50%, 
          #e5e7eb 50%, 
          #e5e7eb 100%)`
                              }}
                            />
                          </div>

                          <div className="relative">
                            <input
                              type="number"
                              min="-1"
                              max="1"
                              step="0.01"
                              value={selectedOffsetX}
                              onChange={(e) => {
                                const value = Number(e.target.value)
                                if (value >= -1 && value <= 1) {
                                  setSelectedOffsetX(value)
                                }
                              }}
                              onBlur={(e) => {
                                const value = Number(e.target.value)
                                if (value < -1) setSelectedOffsetX(-1)
                                if (value > 1) setSelectedOffsetX(1)
                              }}
                              className="w-24 bg-white border-2 border-neutral-200 rounded-xl px-3 py-2 text-center text-lg font-bold text-brand focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2">
                          <div className="text-sm">
                            <p className="text-neutral-900 font-medium">
                              {selectedOffsetX < -0.3 ? 'Left' : selectedOffsetX > 0.3 ? 'Right' : 'Center'}
                            </p>
                            <p className="text-neutral-500 text-xs">
                              {selectedOffsetX < -0.3 ? 'Avatar positioned left' : selectedOffsetX > 0.3 ? 'Avatar positioned right' : 'Avatar centered horizontally'}
                            </p>
                          </div>

                          <div className="flex gap-2">
                            <button
                              onClick={() => setSelectedOffsetX(-0.5)}
                              className={cn(
                                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                                selectedOffsetX === -0.5
                                  ? "bg-brand text-white"
                                  : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                              )}
                            >
                              Left
                            </button>
                            <button
                              onClick={() => setSelectedOffsetX(0)}
                              className={cn(
                                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                                selectedOffsetX === 0
                                  ? "bg-brand text-white"
                                  : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                              )}
                            >
                              Center
                            </button>
                            <button
                              onClick={() => setSelectedOffsetX(0.5)}
                              className={cn(
                                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                                selectedOffsetX === 0.5
                                  ? "bg-brand text-white"
                                  : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                              )}
                            >
                              Right
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Offset Y Control */}
                    <div>
                      <label className="block text-sm font-medium text-neutral-700 mb-2">
                        Offset Y
                        <span className="ml-2 text-neutral-500 font-normal">Vertical position (-1.00 to 1.00)</span>
                      </label>
                      <div className="space-y-3">
                        <div className="flex items-center gap-4">
                          <div className="flex-1">
                            <input
                              type="range"
                              min="-1"
                              max="1"
                              step="0.01"
                              value={selectedOffsetY}
                              onChange={(e) => setSelectedOffsetY(Number(e.target.value))}
                              className="w-full h-2 bg-neutral-200 rounded-lg appearance-none cursor-pointer accent-brand"
                              style={{
                                background: selectedOffsetY >= 0
                                  ? `linear-gradient(to right, 
          #e5e7eb 0%, 
          #e5e7eb 50%, 
          #60a5fa 50%, 
          #60a5fa ${50 + (selectedOffsetY * 50)}%, 
          #e5e7eb ${50 + (selectedOffsetY * 50)}%, 
          #e5e7eb 100%)`
                                  : `linear-gradient(to right, 
          #e5e7eb 0%, 
          #e5e7eb ${50 + (selectedOffsetY * 50)}%, 
          #60a5fa ${50 + (selectedOffsetY * 50)}%, 
          #60a5fa 50%, 
          #e5e7eb 50%, 
          #e5e7eb 100%)`
                              }}
                            />
                          </div>

                          <div className="relative">
                            <input
                              type="number"
                              min="-1"
                              max="1"
                              step="0.01"
                              value={selectedOffsetY}
                              onChange={(e) => {
                                const value = Number(e.target.value)
                                if (value >= -1 && value <= 1) {
                                  setSelectedOffsetY(value)
                                }
                              }}
                              onBlur={(e) => {
                                const value = Number(e.target.value)
                                if (value < -1) setSelectedOffsetY(-1)
                                if (value > 1) setSelectedOffsetY(1)
                              }}
                              className="w-24 bg-white border-2 border-neutral-200 rounded-xl px-3 py-2 text-center text-lg font-bold text-brand focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2">
                          <div className="text-sm">
                            <p className="text-neutral-900 font-medium">
                              {selectedOffsetY < -0.3 ? 'Upper' : selectedOffsetY > 0.3 ? 'Lower' : 'Center'}
                            </p>
                            <p className="text-neutral-500 text-xs">
                              {selectedOffsetY < -0.3 ? 'Avatar positioned upper' : selectedOffsetY > 0.3 ? 'Avatar positioned lower' : 'Avatar centered vertically'}
                            </p>
                          </div>

                          <div className="flex gap-2">
                            <button
                              onClick={() => setSelectedOffsetY(-0.5)}
                              className={cn(
                                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                                selectedOffsetY === -0.5
                                  ? "bg-brand text-white"
                                  : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                              )}
                            >
                              Upper
                            </button>
                            <button
                              onClick={() => setSelectedOffsetY(0)}
                              className={cn(
                                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                                selectedOffsetY === 0
                                  ? "bg-brand text-white"
                                  : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                              )}
                            >
                              Center
                            </button>
                            <button
                              onClick={() => setSelectedOffsetY(0.5)}
                              className={cn(
                                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                                selectedOffsetY === 0.5
                                  ? "bg-brand text-white"
                                  : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"
                              )}
                            >
                              Lower
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Documentation Link */}
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
                      <div className="flex items-start gap-3">
                        <svg className="w-5 h-5 text-blue-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <div>
                          <p className="text-sm font-medium text-blue-900 mb-1">Need help with settings?</p>
                          <a
                            href="https://docs.heygen.com/page/tools-1"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sm text-blue-600 hover:text-blue-700 underline flex items-center gap-1"
                          >
                            Click here for more information
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                            </svg>
                          </a>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Preview Settings Card */}
                  <div className="bg-brand/5 border-2 border-brand/20 rounded-xl p-4">
                    <p className="text-sm font-medium text-brand mb-2">Selected Configuration</p>
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <span className="text-neutral-600">Aspect Ratio:</span>
                        <span className="ml-2 font-semibold text-neutral-900">{selectedAspectRatio.width}×{selectedAspectRatio.height}</span>
                      </div>
                      <div>
                        <span className="text-neutral-600">Expression:</span>
                        <span className="ml-2 font-semibold text-neutral-900 capitalize">{selectedExpression}</span>
                      </div>
                      <div>
                        <span className="text-neutral-600">Talking Style:</span>
                        <span className="ml-2 font-semibold text-neutral-900 capitalize">{selectedTalkingStyle}</span>
                      </div>
                      <div>
                        <span className="text-neutral-600">Voice Pitch:</span>
                        <span className="ml-2 font-semibold text-neutral-900">{selectedPitch}/10</span>
                      </div>

                    </div>
                  </div>
                </div>
              )}
              {modalStep === 'background' && (
                <div className="space-y-6">
                  {/* Upload Area */}
                  <div className="border-2 border-dashed border-neutral-300 rounded-xl p-8 text-center hover:border-brand transition-colors">
                    <input
                      type="file"
                      id="background-upload"
                      accept="image/*"
                      onChange={handleBackgroundFileChange}
                      className="hidden"
                    />
                    <label
                      htmlFor="background-upload"
                      className="cursor-pointer flex flex-col items-center"
                    >
                      {backgroundPreview ? (
                        <div className="relative w-full max-w-md">
                          <img
                            src={backgroundPreview}
                            alt="Background preview"
                            className="w-full h-64 object-cover rounded-lg"
                          />
                          <button
                            onClick={(e) => {
                              e.preventDefault()
                              setSelectedBackground(null)
                              setBackgroundPreview(null)
                              setBackgroundUrl(null)
                            }}
                            className="absolute top-2 right-2 p-2 bg-red-500 text-white rounded-full hover:bg-red-600 transition-colors"
                          >
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mb-4">
                            <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                            </svg>
                          </div>
                          <p className="text-lg font-semibold text-neutral-900 mb-2">
                            Upload Background Image
                          </p>
                          <p className="text-sm text-neutral-500 mb-4">
                            Click to browse or drag and drop<br />
                            PNG, JPG, GIF up to 10MB
                          </p>
                          <div className="inline-flex items-center gap-2 px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand/90 transition-colors">
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                            </svg>
                            Choose File
                          </div>
                        </>
                      )}
                    </label>
                  </div>

                  {/* Error Message */}
                  {backgroundError && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-start gap-3">
                      <svg className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <p className="text-sm text-red-600">{backgroundError}</p>
                    </div>
                  )}

                  {/* Upload Button */}
                  {selectedBackground && !backgroundUrl && (
                    <button
                      onClick={uploadBackground}
                      disabled={uploadingBackground}
                      className={cn(
                        'w-full py-3 rounded-xl font-semibold transition-colors flex items-center justify-center gap-2',
                        uploadingBackground
                          ? 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                          : 'bg-brand text-white hover:bg-brand/90'
                      )}
                    >
                      {uploadingBackground ? (
                        <>
                          <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                          Uploading...
                        </>
                      ) : (
                        <>
                          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                          </svg>
                          Upload Background
                        </>
                      )}
                    </button>
                  )}

                  {/* Success Message */}
                  {backgroundUrl && (
                    <div className="bg-green-50 border border-green-200 rounded-lg p-4 flex items-start gap-3">
                      <svg className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <div>
                        <p className="text-sm font-semibold text-green-900">Background uploaded successfully!</p>
                        <p className="text-xs text-green-600 mt-1">You can proceed to create your video</p>
                      </div>
                    </div>
                  )}

                  {/* Skip Option */}
                  <div className="text-center">
                    <p className="text-sm text-neutral-600 mb-2">
                      or skip this step to use default background
                    </p>
                  </div>
                </div>
              )}
              {modalStep === 'voice' && (
                <div className="space-y-6">
                  {/* Gender Toggle */}
                  <div className="flex items-center justify-center gap-4 p-4 bg-neutral-50 rounded-xl">
                    <button
                      onClick={() => {
                        setSelectedGender('male')
                        fetchVoices('male')
                        setSelectedVoice(null)
                      }}
                      className={cn(
                        'px-6 py-2.5 rounded-lg font-semibold transition-all',
                        selectedGender === 'male'
                          ? 'bg-brand text-white shadow-md'
                          : 'bg-white text-neutral-600 hover:text-brand'
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                        </svg>
                        Male
                      </div>
                    </button>
                    <button
                      onClick={() => {
                        setSelectedGender('female')
                        fetchVoices('female')
                        setSelectedVoice(null)
                      }}
                      className={cn(
                        'px-6 py-2.5 rounded-lg font-semibold transition-all',
                        selectedGender === 'female'
                          ? 'bg-brand text-white shadow-md'
                          : 'bg-white text-neutral-600 hover:text-brand'
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                        </svg>
                        Female
                      </div>
                    </button>
                  </div>

                  {/* Voices List */}
                  {loadingVoices ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand mb-4"></div>
                      <p className="text-neutral-600">Loading voices...</p>
                    </div>
                  ) : voiceError ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <svg className="w-16 h-16 text-red-300 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <p className="text-red-600 text-lg mb-2">Error loading voices</p>
                      <p className="text-neutral-500 text-sm mb-4">{voiceError}</p>
                      <button
                        onClick={() => fetchVoices(selectedGender)}
                        className="px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand/90 transition-colors"
                      >
                        Try Again
                      </button>
                    </div>
                  ) : voices.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12">
                      <svg className="w-16 h-16 text-neutral-300 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                      </svg>
                      <p className="text-neutral-600 text-lg">No voices available</p>
                      <p className="text-neutral-500 text-sm">Try selecting a different gender</p>
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-[400px] overflow-y-auto">
                      {voices.map((voice) => (
                        <button
                          key={voice.voice_id}
                          onClick={() => setSelectedVoice(voice.voice_id)}
                          className={cn(
                            'w-full p-4 rounded-xl border-2 transition-all text-left hover:shadow-md',
                            selectedVoice === voice.voice_id
                              ? 'border-brand bg-brand/5 shadow-lg ring-2 ring-brand/20'
                              : 'border-neutral-200 hover:border-brand/50'
                          )}
                        >
                          <div className="flex items-center justify-between gap-4">
                            <div className="flex-1 min-w-0">
                              <p className="font-semibold text-neutral-900 mb-1">{voice.name}</p>
                              <p className="text-sm text-neutral-600">{voice.language} • {voice.gender}</p>
                            </div>

                            <div className="flex items-center gap-2 flex-shrink-0">
                              {/* Play Preview Button */}
                              {voice.preview_audio && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    playVoicePreview(voice.preview_audio, voice.voice_id)
                                  }}
                                  className={cn(
                                    'p-2 rounded-lg transition-colors',
                                    playingAudio === voice.voice_id
                                      ? 'bg-brand text-white'
                                      : 'bg-neutral-100 text-neutral-600 hover:bg-brand hover:text-white'
                                  )}
                                >
                                  {playingAudio === voice.voice_id ? (
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 9v6m4-6v6m7-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                    </svg>
                                  ) : (
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                    </svg>
                                  )}
                                </button>
                              )}

                              {/* Selected Checkmark */}
                              {selectedVoice === voice.voice_id && (
                                <div className="w-6 h-6 bg-brand rounded-full flex items-center justify-center">
                                  <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                  </svg>
                                </div>
                              )}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {/* ADD THIS NEW GENERATE STEP */}
              {modalStep === 'generate' && (
                <div className="space-y-6">
                  {/* Summary Card */}
                  <div className="bg-gradient-to-br from-brand/5 to-brand/10 border-2 border-brand/20 rounded-xl p-6">
                    <h3 className="text-lg font-bold text-neutral-900 mb-4 flex items-center gap-2">
                      <svg className="w-6 h-6 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                      </svg>
                      Video Configuration Summary
                    </h3>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="bg-white rounded-lg p-4">
                        <p className="text-xs text-neutral-500 mb-1">Language</p>
                        <p className="font-semibold text-neutral-900">
                          {locales.find(l => l.locale === selectedLocale)?.locale_name || selectedLocale}
                        </p>
                      </div>
                      <div className="bg-white rounded-lg p-4">
                        <p className="text-xs text-neutral-500 mb-1">Aspect Ratio</p>
                        <p className="font-semibold text-neutral-900">
                          {selectedAspectRatio.width} × {selectedAspectRatio.height}
                        </p>
                      </div>

                      <div className="bg-white rounded-lg p-4">
                        <p className="text-xs text-neutral-500 mb-1">Avatar</p>
                        <p className="font-semibold text-neutral-900">
                          {avatars.find(a => a.avatar_id === selectedAvatar)?.avatar_name || 'Selected'}
                        </p>
                      </div>

                      <div className="bg-white rounded-lg p-4">
                        <p className="text-xs text-neutral-500 mb-1">Expression</p>
                        <p className="font-semibold text-neutral-900 capitalize">{selectedExpression}</p>
                      </div>

                      <div className="bg-white rounded-lg p-4">
                        <p className="text-xs text-neutral-500 mb-1">Talking Style</p>
                        <p className="font-semibold text-neutral-900 capitalize">{selectedTalkingStyle}</p>
                      </div>

                      <div className="bg-white rounded-lg p-4">
                        <p className="text-xs text-neutral-500 mb-1">Voice</p>
                        <p className="font-semibold text-neutral-900">
                          {voices.find(v => v.voice_id === selectedVoice)?.name || 'Selected'}
                        </p>
                      </div>

                      <div className="bg-white rounded-lg p-4">
                        <p className="text-xs text-neutral-500 mb-1">Background</p>
                        <p className="font-semibold text-neutral-900">
                          {backgroundUrl ? 'Custom Image' : 'Default Video'}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Emotion Selector */}
                  {/* Emotion Selector */}
                  <div>
                    <label className="block text-sm font-medium text-neutral-700 mb-3">
                      Voice Emotion
                      <span className="ml-2 text-neutral-500 font-normal">Optional enhancement</span>
                    </label>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                      {['Excited', 'Friendly', 'Serious', 'Soothing', 'Broadcaster', 'Angry'].map((emotion) => (
                        <button
                          key={emotion}
                          onClick={() => setSelectedEmotion(emotion)}
                          className={cn(
                            'px-4 py-3 rounded-xl border-2 transition-all font-medium',
                            selectedEmotion === emotion
                              ? 'border-brand bg-brand/10 text-brand'
                              : 'border-neutral-200 text-neutral-600 hover:border-brand/50'
                          )}
                        >
                          {emotion}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Script Preview */}
                  {/* Script Preview - MAKE THIS EDITABLE TOO */}
                  <div className="border-2 border-neutral-200 rounded-xl p-6 bg-neutral-50">
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="font-semibold text-neutral-900">Script (Editable)</h3>
                      <span className="text-xs text-neutral-500">
                        {script.length} characters
                      </span>
                    </div>
                    <textarea
                      value={script}
                      onChange={(e) => setScript(e.target.value)}
                      className="w-full min-h-[120px] max-h-40 p-4 border-2 border-neutral-200 rounded-lg focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 resize-y font-sans text-sm text-neutral-700 leading-relaxed bg-white"
                      placeholder="Edit your script before generating..."
                    />
                  </div>

                  {/* Generation Status */}
                  {generatingVideo && (
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-6 flex flex-col items-center">
                      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand mb-4"></div>
                      <p className="text-brand font-semibold mb-1">Generating your video...</p>
                      <p className="text-sm text-neutral-600">This may take a few moments</p>
                    </div>
                  )}

                  {/* Error Message */}
                  {videoGenerationError && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-start gap-3">
                      <svg className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <div>
                        <p className="text-sm font-semibold text-red-900">Video generation failed</p>
                        <p className="text-xs text-red-600 mt-1">{videoGenerationError}</p>
                      </div>
                    </div>
                  )}

                  {/* Success Message */}
                  {/* Success Message */}
                  {videoData && (
                    <div className={cn(
                      "border rounded-lg p-6",
                      videoStatus === 'completed'
                        ? 'bg-green-50 border-green-200'
                        : 'bg-blue-50 border-blue-200'
                    )}>
                      <div className="flex items-start gap-3 mb-4">
                        {videoStatus === 'completed' ? (
                          <svg className="w-6 h-6 text-green-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                          </svg>
                        ) : (
                          <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-brand flex-shrink-0"></div>
                        )}
                        <div>
                          <p className={cn(
                            "font-semibold text-lg",
                            videoStatus === 'completed' ? 'text-green-900' : 'text-blue-900'
                          )}>
                            {videoStatus === 'completed' ? 'Video ready!' : 'Video processing...'}
                          </p>
                          <p className={cn(
                            "text-sm mt-1",
                            videoStatus === 'completed' ? 'text-green-700' : 'text-blue-700'
                          )}>
                            {videoStatus === 'completed'
                              ? 'Your video has been generated successfully.'
                              : `Status: ${videoStatus || 'pending'}. Video ID: ${videoData.video_id || 'Pending'}`
                            }
                          </p>
                        </div>
                      </div>
                      {savingToDatabase && (
                        <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-center gap-2">
                          <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-brand"></div>
                          <p className="text-sm text-blue-700">Saving to your library...</p>
                        </div>
                      )}

                      {videoData.video_id && (
                        <button
                          onClick={() => {
                            window.location.href = `/dashboard/videos/${videoData.video_id}`
                          }}
                          className={cn(
                            "w-full px-4 py-2.5 rounded-lg transition-colors flex items-center justify-center gap-2 font-medium",
                            videoStatus === 'completed'
                              ? 'bg-green-600 hover:bg-green-700 text-white'
                              : 'bg-blue-600 hover:bg-blue-700 text-white'
                          )}
                        >
                          {videoStatus === 'completed' ? 'View Video' : 'View Status'}
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                          </svg>
                        </button>
                      )}
                    </div>

                  )}

                </div>
              )}
            </div>

            {/* Modal Footer */}
            {/* Modal Footer */}
            {/* Modal Footer */}
            {/* Modal Footer */}
            {/* Modal Footer */}
            <div className="p-6 border-t border-neutral-200 flex items-center justify-between gap-4">
              <button
                onClick={() => {
                  if (modalStep === 'generate') {
                    setModalStep('voice')
                  } else if (modalStep === 'voice') {
                    setModalStep('background')
                  } else if (modalStep === 'background') {
                    setModalStep('settings')
                  } else if (modalStep === 'settings') {
                    setModalStep('avatar')
                  } else if (modalStep === 'avatar') {
                    setModalStep('script')
                  } else if (modalStep === 'script') {
                    setModalStep('language')
                  } else {
                    closeModal()
                  }
                }}
                disabled={generatingVideo || !!videoData}
                className={cn(
                  'px-6 py-2.5 rounded-xl font-medium transition-colors',
                  generatingVideo || videoData
                    ? 'bg-neutral-100 text-neutral-400 cursor-not-allowed'
                    : 'text-neutral-700 hover:bg-neutral-100'
                )}
              >
                {modalStep === 'language' ? 'Cancel' : 'Back'}
              </button>

              {modalStep === 'language' ? (
                <button
                  onClick={handleLanguageNext}
                  disabled={!selectedLocale}
                  className={cn(
                    'px-6 py-2.5 rounded-xl font-semibold transition-colors flex items-center gap-2',
                    selectedLocale
                      ? 'bg-brand text-white hover:bg-brand/90'
                      : 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                  )}
                >
                  Next
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                  </svg>
                </button>
              ) : modalStep === 'script' ? (
                <button
                  onClick={handleScriptNext}
                  disabled={!script || loadingScript}
                  className={cn(
                    'px-6 py-2.5 rounded-xl font-semibold transition-colors flex items-center gap-2',
                    script && !loadingScript
                      ? 'bg-brand text-white hover:bg-brand/90'
                      : 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                  )}
                >
                  Next
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                  </svg>
                </button>
              ) : modalStep === 'avatar' ? (
                <button
                  onClick={handleAvatarNext}
                  disabled={!selectedAvatar}
                  className={cn(
                    'px-6 py-2.5 rounded-xl font-semibold transition-colors flex items-center gap-2',
                    selectedAvatar
                      ? 'bg-brand text-white hover:bg-brand/90'
                      : 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                  )}
                >
                  Next
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                  </svg>
                </button>
              ) : modalStep === 'settings' ? (
                <button
                  onClick={handleSettingsNext}
                  className="px-6 py-2.5 rounded-xl font-semibold bg-brand text-white hover:bg-brand/90 transition-colors flex items-center gap-2"
                >
                  Next
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                  </svg>
                </button>
              ) : modalStep === 'background' ? (
                <button
                  onClick={handleBackgroundNext}
                  disabled={uploadingBackground}
                  className={cn(
                    'px-6 py-2.5 rounded-xl font-semibold transition-colors flex items-center gap-2',
                    uploadingBackground
                      ? 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                      : 'bg-brand text-white hover:bg-brand/90'
                  )}
                >
                  Next
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                  </svg>
                </button>
              ) : modalStep === 'voice' ? (
                <button
                  onClick={handleVoiceNext}
                  disabled={!selectedVoice}
                  className={cn(
                    'px-6 py-2.5 rounded-xl font-semibold transition-colors flex items-center gap-2',
                    selectedVoice
                      ? 'bg-brand text-white hover:bg-brand/90'
                      : 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                  )}
                >
                  Next
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                  </svg>
                </button>
              ) : (
                <button
                  onClick={generateVideo}
                  disabled={generatingVideo || !!videoData}
                  className={cn(
                    'px-6 py-2.5 rounded-xl font-semibold transition-colors flex items-center gap-2',
                    generatingVideo || videoData
                      ? 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                      : 'bg-brand text-white hover:bg-brand/90'
                  )}
                >
                  {generatingVideo ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                      Generating...
                    </>
                  ) : videoData ? (
                    <>
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                      Generated
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      Generate Video
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {/* YouTube Upload Modal */}
      {showYoutubeModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden">

            {/* Header */}
            <div className="p-6 border-b border-neutral-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-red-100 rounded-xl flex items-center justify-center">
                  <svg className="w-6 h-6 text-[#FF0000]" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                  </svg>
                </div>
                <div>
                  <h2 className="text-lg font-bold text-neutral-900">Post to YouTube</h2>
                  <p className="text-sm text-neutral-500">Fill in your video details</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowYoutubeModal(false)
                  setYoutubeUploadVideo(null)
                  setYoutubeUploadSuccess(false)
                }}
                className="p-2 hover:bg-neutral-100 rounded-lg transition-colors"
              >
                <svg className="w-5 h-5 text-neutral-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Body */}
            <div className="p-6 space-y-4">
              {youtubeUploadSuccess ? (
                <div className="flex flex-col items-center py-8 text-center">
                  <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mb-4">
                    <svg className="w-8 h-8 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                  <h3 className="text-lg font-bold text-neutral-900 mb-2">Upload started!</h3>
                  <p className="text-sm text-neutral-600">Your video is being uploaded to YouTube. It may take a few minutes to appear on your channel.</p>
                  <button
                    onClick={() => {
                      setShowYoutubeModal(false)
                      setYoutubeUploadVideo(null)
                      setYoutubeUploadSuccess(false)
                    }}
                    className="mt-6 px-6 py-2.5 bg-brand text-white rounded-xl font-semibold hover:bg-brand/90 transition-colors"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-sm font-medium text-neutral-700 mb-1.5">Title *</label>
                    <input
                      type="text"
                      value={youtubeForm.title}
                      onChange={(e) => setYoutubeForm(prev => ({ ...prev, title: e.target.value }))}
                      placeholder="Enter video title"
                      className="w-full border-2 border-neutral-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-neutral-700 mb-1.5">Description</label>
                    <textarea
                      value={youtubeForm.description}
                      onChange={(e) => setYoutubeForm(prev => ({ ...prev, description: e.target.value }))}
                      placeholder="Enter video description"
                      rows={3}
                      className="w-full border-2 border-neutral-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-neutral-700 mb-1.5">Privacy</label>
                    <select
                      value={youtubeForm.privacy}
                      onChange={(e) => setYoutubeForm(prev => ({ ...prev, privacy: e.target.value }))}
                      className="w-full border-2 border-neutral-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                    >
                      <option value="private">Private</option>
                      <option value="unlisted">Unlisted</option>
                      <option value="public">Public</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-neutral-700 mb-1.5">
                      Tags
                      <span className="ml-2 text-neutral-400 font-normal text-xs">comma-separated</span>
                    </label>
                    <input
                      type="text"
                      value={youtubeForm.tags}
                      onChange={(e) => setYoutubeForm(prev => ({ ...prev, tags: e.target.value }))}
                      placeholder="news, ai, technology"
                      className="w-full border-2 border-neutral-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
                    />
                  </div>
                </>
              )}
            </div>

            {/* Footer */}
            {!youtubeUploadSuccess && (
              <div className="p-6 border-t border-neutral-200 flex justify-end gap-3">
                <button
                  onClick={() => {
                    setShowYoutubeModal(false)
                    setYoutubeUploadVideo(null)
                  }}
                  className="px-5 py-2.5 text-neutral-700 hover:bg-neutral-100 rounded-xl font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={async () => {
                    if (!youtubeUploadVideo || !youtubeForm.title) return
                    setUploadingToYoutube(true)
                    const supabase = createClient()
                    const { data: { user } } = await supabase.auth.getUser()
                    if (!user) return

                    try {
                      const res = await fetch('/api/youtube/post-video', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          user_id: user.id,
                          title: youtubeForm.title,
                          description: youtubeForm.description,
                          privacy: youtubeForm.privacy,
                          tags: youtubeForm.tags.split(',').map((t: string) => t.trim()).filter(Boolean),
                          video_s3_url: youtubeUploadVideo.video_s3_url,
                        }),
                      })

                      if (res.ok) {
                        setYoutubeUploadSuccess(true)
                      } else {
                        const err = await res.json()
                        alert(err.error || 'Upload failed')
                      }
                    } finally {
                      setUploadingToYoutube(false)
                    }
                  }}
                  disabled={!youtubeForm.title || uploadingToYoutube}
                  className={cn(
                    'px-6 py-2.5 rounded-xl font-semibold transition-colors flex items-center gap-2',
                    youtubeForm.title && !uploadingToYoutube
                      ? 'bg-[#FF0000] text-white hover:bg-red-600'
                      : 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                  )}
                >
                  {uploadingToYoutube ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                      Uploading...
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                      </svg>
                      Post to YouTube
                    </>
                  )}
                </button>
              </div>
            )}

          </div>
        </div>
      )}
  if (!user) {
    redirect('/auth/login')
  }

  // Fetch recent articles with privacy filter
  const { data: articles } = await supabase
    .from('news')
    .select('news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", source_type, publisher_id')
    .or(`source_type.eq.editorial,publisher_id.eq.${user.id}`)
    .order('date', { ascending: false })
    .limit(100)

  // Fetch user's videos
  const { data: videos } = await supabase
    .from('videos')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <VideoStudio
        articles={articles || []}
        videos={(videos || []) as VideoRecord[]}
      />
    </div>
  )
}
