import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const body = await req.json();
  const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY;
  const url = `https://api.heygen.com/v1/video_status.get?video_id=${body.video_id}`;

  const headers = {
    accept: 'application/json',
    'x-api-key': HEYGEN_API_KEY || '',
  };

  const response = await fetch(url, {
    method: 'GET',
    headers,
  });

  if (!response.ok) {
    const error = await response.json();
    return NextResponse.json({ error }, { status: response.status });
  }

  const data = await response.json();
  return NextResponse.json(data);
}