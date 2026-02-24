import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { v4 as uuidv4 } from 'uuid';

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const avatar = formData.get('avatar') as string;
    const platform = formData.get('platform') as string;
    const title = formData.get('title') as string;
    const userId = formData.get('user_id') as string;
    const news_id = formData.get('news_id') as string;
    const videoUrl = formData.get('video_url') as string;

    if (!avatar || !platform || !title || !userId || !news_id || !videoUrl) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    const videoResponse = await fetch(videoUrl);
    if (!videoResponse.ok) {
      return NextResponse.json({ error: 'Failed to download video from provided URL' }, { status: 400 });
    }

    const contentType = videoResponse.headers.get('content-type') || 'video/mp4';
    const arrayBuffer = await videoResponse.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const urlFileName = videoUrl.split('/').pop()?.split('?')[0] || 'video.mp4';
    const fileName = `${userId}/${Date.now()}-${urlFileName}`;

    const { error: uploadError } = await supabase.storage
      .from('videos')
      .upload(fileName, buffer, { contentType });

    if (uploadError) {
      console.error('Error uploading video file:', uploadError);
      return NextResponse.json({ error: 'Failed to upload video to storage' }, { status: 500 });
    }

    const { data: urlData } = supabase.storage
      .from('videos')
      .getPublicUrl(fileName);

    if (!urlData?.publicUrl) {
      return NextResponse.json({ error: 'Failed to generate video URL' }, { status: 500 });
    }

    const { data, error, status, statusText } = await supabase
      .from('videos')
      .insert([{
        id: uuidv4(),
        video_url: videoUrl,
        avatar,
        platform,
        title,
        user_id: userId,
        news_id
      }])
      .select();
    
    if (error) {
      console.error('Error inserting video data:', error);
      return NextResponse.json({ error: 'Failed to save video data' }, { status: 500 });
    }

    return NextResponse.json({ message: 'Video saved successfully', data }, { status: 201 });
  } catch (err) {
    console.error('Unexpected error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const user_id = searchParams.get('user_id');

    if (!user_id) {
      return NextResponse.json({ error: 'Missing user_id parameter' }, { status: 400 });
    }

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
    
    // Fetch videos by user_id
    const { data, error } = await supabase
      .from('videos')
      .select('*')
      .eq('user_id', user_id);

    if (error) {
      console.error('Error fetching videos:', error);
      return NextResponse.json({ error: 'Failed to fetch videos' }, { status: 500 });
    }

    return NextResponse.json({ data }, { status: 200 });
  } catch (err) {
    console.error('Unexpected error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}