import { NextResponse } from 'next/server';
import https from 'https';

// Define the type for video
type Video = {
  video_id: string;
  status: string;
  video_title: string;
  created_at: number;
  type: string;
  folder_id: string | null;
};

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get('token') || '';

  const options = {
    method: 'GET',
    hostname: 'api.heygen.com',
    port: null,
    path: `/v1/video.list?limit=100${token ? `&token=${token}` : ''}`,
    headers: {
      accept: 'application/json',
      'x-api-key': process.env.HEYGEN_API_KEY || '',
    },
  };

  return new Promise((resolve) => {
    const req = https.request(options, (res) => {
      const chunks: Uint8Array[] = [];

      res.on('data', (chunk) => {
        chunks.push(chunk);
      });

      res.on('end', () => {
        const body = Buffer.concat(chunks).toString();
        try {
          const data = JSON.parse(body);
          if (res.statusCode !== 200) {
            console.error('API Error:', data);
            resolve(NextResponse.json({ error: data.message || 'Unknown error' }, { status: res.statusCode }));
          } else {
            // Add video URLs to the response data
            if (data && data.data && Array.isArray(data.data.videos)) {
              data.data.videos = data.data.videos.map((video: Video) => ({
                ...video,
                video_url: `https://app.heygen.com/share/${video.video_id}`
              }));
            }

            console.log('Success Response with URLs:', data);
            resolve(NextResponse.json(data));
          }
        } catch (error) {
          console.error('Failed to parse response:', error, 'Response Body:', body);
          resolve(NextResponse.json({ error: 'Failed to parse response' }, { status: 500 }));
        }
      });
    });

    req.on('error', (error) => {
      console.error('Request error:', error);
      resolve(NextResponse.json({ error: 'Request failed' }, { status: 500 }));
    });

    req.end();
  });
}