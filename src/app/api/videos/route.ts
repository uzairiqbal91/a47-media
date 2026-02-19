import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js'

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { avatar, platform, title, user_id, news_id, video_file } = body;

    // Validate required fields
    if (!avatar || !platform || !title || !user_id || !news_id || !video_file) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const supabase = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    // Upload video file to Supabase storage bucket in user-specific folder
    const fileName = `${user_id}/${Date.now()}.mp4`;
    const { error: uploadError } = await supabase.storage
      .from('video_gen_A47')
      .upload(fileName, Buffer.from(video_file, 'base64'), {
        contentType: 'video/mp4',
      });

    if (uploadError) {
      console.error('Error uploading video file:', uploadError);
      return NextResponse.json({ error: 'Failed to upload video file' }, { status: 500 });
    }

    // Generate video_url from Supabase storage path
    const { data: urlData } = supabase.storage
      .from('video_gen_A47')
      .getPublicUrl(fileName);

    if (!urlData?.publicUrl) {
      console.error('Failed to generate public URL');
      return NextResponse.json({ error: 'Failed to generate video URL' }, { status: 500 });
    }

    // Insert video data into the database
    const { data, error } = await supabase.from('videos').insert([
      { video_url: urlData.publicUrl, avatar, platform, title, user_id, news_id, storage_path: fileName },
    ]);

    if (error) {
      console.error('Error inserting video data:', error);
      return NextResponse.json({ error: 'Failed to save video data' }, { status: 500 });
    }

    return NextResponse.json({ message: 'Video data saved successfully', data }, { status: 201 });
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
      process.env.SUPABASE_URL!,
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