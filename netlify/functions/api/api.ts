import { GoogleGenAI } from '@google/genai';
import bodyParser from 'body-parser';
import cloudinary from 'cloudinary';
import cors from 'cors';
import dotenv from 'dotenv';
import express, { Router } from 'express';
import fs from 'fs/promises';
import Atobtoa from 'lesca-atobtoa';
import BunnyCDN from 'lesca-node-bunnycdn';
import { writeFileSync } from 'node:fs';
import path from 'path';
import serverless from 'serverless-http';
import sharp from 'sharp';
import { SETTING, TType } from '../../../setting';
import { CloudinaryUploadedResult, TUploadRespond } from '../../../setting/type';
import { REST_PATH, VIDEO_RESOLUTION } from '../../../src/settings/config';
import { UserType } from '../../../src/settings/type';
import { limit, messages } from '../config';
import connect from './connect';
import deleteOne from './delete';
import insert, { insertMany } from './insert';
import select from './select';
import update from './update';

dotenv.config({ path: `.env.${process.env.NODE_ENV}` });
const app = express();

app.use(bodyParser.json({ limit }));
app.use(bodyParser.urlencoded({ extended: true, limit }));
app.use(express.json({ limit }));

cloudinary.v2.config({
  cloud_name: process.env.CLOUDINARY_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

const bunnyCdnConfig = {
  password: process.env.BUNNY_PASSWORD || 'unset',
  storageZone: process.env.BUNNY_STORAGE_ZONE || 'demo',
  folderName: process.env.BUNNY_FOLDER_NAME || '',
  region: process.env.BUNNY_REGION || 'SG',
};

const storageType: 'cloudinary' | 'bunnycdn' =
  process.env.CLOUD_STORAGE_TYPE === 'cloudinary' ? 'cloudinary' : 'bunnycdn';

app.use(cors({ origin: '*' }));
app.use(express.json());

const router = Router();

const extractImageFromDataUrl = (dataUrl: string) => {
  const matched = dataUrl.match(/^data:(.+);base64,(.+)$/);
  if (!matched) {
    return null;
  }

  return {
    mimeType: matched[1],
    imageBytes: matched[2],
  };
};

const getExtensionByMimeType = (mimeType: string) => {
  const mapping: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/bmp': 'bmp',
    'image/svg+xml': 'svg',
  };

  return mapping[mimeType.toLowerCase()] || 'png';
};

const formatDateFolder = (date: Date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const formatTimestamp = (date: Date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${y}${m}${d}${hh}${mm}${ss}${ms}`;
};

const createSortableRandomFileName = (extension: string) => {
  const now = new Date();
  const timestamp = formatTimestamp(now);
  const random = Math.random().toString(36).slice(2, 10);
  return {
    fileName: `${timestamp}-${random}.${extension}`,
    dateFolder: formatDateFolder(now),
  };
};

const toPublicPath = (filePath: string) => {
  const publicRoot = path.resolve(process.cwd(), 'public');
  if (filePath.includes(publicRoot)) {
    return `${path.relative(publicRoot, filePath).split(path.sep).join('/')}`;
  }

  return path.relative(process.cwd(), filePath).split(path.sep).join('/');
};

// --- Omni 影片（Interactions API）---
// 1.2 支援 3–15 秒、360p–4K、16:9／9:16、含音訊；解析度由 settings/config.ts 的 VIDEO_RESOLUTION 設定。
const OMNI_MODEL = 'gemini-omni-1.2-flash';
const OMNI_LOCATION = 'global';
const OMNI_VIDEO_FORMAT = {
  type: 'video' as const,
  delivery: 'inline' as const, // 影片要存成本機檔案，需直接回傳 bytes
  aspect_ratio: '9:16' as const,
  duration: '10s', // 3s–15s
  resolution: VIDEO_RESOLUTION,
};

type OmniVideo = { videoBytes?: string; uri?: string };

// 影片在 interaction.steps[].content[] 的 { type:'video' } 裡（data 為 base64）
function extractOmniVideos(interaction: any): OmniVideo[] {
  const videos: OmniVideo[] = [];
  for (const step of interaction?.steps ?? []) {
    for (const content of step?.content ?? []) {
      if (content?.type === 'video' && (content.data || content.uri)) {
        videos.push({ videoBytes: content.data, uri: content.uri });
      }
    }
  }
  return videos;
}

// 非串流時，內容封鎖可能寫在 interaction 裡，也可能是 HTTP 錯誤，兩者都用這裡判斷
const toOmniFailure = (error: any, operationName = '') => {
  const detail = `${error?.message ?? ''} ${JSON.stringify(error) ?? ''}`;
  const isContentBlocked = /content_blocked|prohibited_content/.test(detail);
  if (error?.status === 429) {
    return {
      res: false,
      code: 'rate_limited',
      msg: 'Google 忙線或額度不足，影片尚未生成',
      error,
      // 標頭可能不存在或不是秒數，此時由前端使用預設值
      data: { operationName, retryAfter: Number(error.headers?.get?.('retry-after')) || undefined },
    };
  }
  return {
    res: false,
    code: isContentBlocked ? 'content_blocked' : 'generate_failed',
    msg: isContentBlocked ? '版權或安全策略過濾，影片生成失敗' : '影片生成失敗',
    error,
    data: { operationName },
  };
};

router.post(`/${REST_PATH.login}`, async (req, res) => {
  const { body } = req;
  const connection = await connect();
  if (!connection.res) {
    res.status(200).json({ res: false, msg: messages.connectError });
  } else {
    if (body.email === process.env.ADMIN_EMAIL) {
      const type = UserType.Admin;
      const name = body.name || 'super user';
      const timestamp = new Date().toISOString();
      const data = { type, name, timestamp, email: body.email };
      const token = Atobtoa.toBase64(data);
      res.status(200).json({ res: true, token, type });
    } else {
      const respond = await select({ collection: SETTING.mongodb[0].collection });
      const data = respond.data as Extract<TType, { email: string }>[];
      const matched = data.filter((item) => item.email === body.email);
      if (matched.length === 0) res.status(200).json({ res: false, type: UserType.Guest });
      else {
        const type = matched[0].type as UserType;
        const name = body.name || '';
        const timestamp = body.updated_at || new Date().toISOString();
        const email = matched[0].email;
        const data = { type, name, email, timestamp };
        const token = Atobtoa.toBase64(data);
        res.status(200).json({ res: true, token, type });
      }
    }
  }
});

router.get(`/${REST_PATH.connect}`, async (_, res) => {
  const respond = await connect();
  res.status(200).json(respond);
});

router.post(`/${REST_PATH.select}`, async (req, res) => {
  const connection = await connect();
  if (!connection.res) {
    res.status(200).json({ res: false, msg: messages.connectError });
  } else {
    const respond = await select(req.body);
    res.status(200).json(respond);
  }
});

router.post(`/${REST_PATH.insert}`, async (req, res) => {
  const connection = await connect();
  if (!connection.res) {
    res.status(200).json({ res: false, msg: messages.connectError });
  } else {
    const respond = await insert(req.body);
    res.status(200).json(respond);
  }
});

router.post(`/${REST_PATH.insertMany}`, async (req, res) => {
  const connection = await connect();
  if (!connection.res) {
    res.status(200).json({ res: false, msg: messages.connectError });
  } else {
    const respond = await insertMany(req.body);
    res.status(200).json(respond);
  }
});

router.post(`/${REST_PATH.delete}`, async (req, res) => {
  const connection = await connect();
  if (!connection.res) {
    res.status(200).json({ res: false, msg: messages.connectError });
  } else {
    const respond = await deleteOne(req.body);
    res.status(200).json(respond);
  }
});

router.post(`/${REST_PATH.update}`, async (req, res) => {
  const connection = await connect();
  if (!connection.res) {
    res.status(200).json({ res: false, msg: messages.connectError });
  } else {
    const respond = await update(req.body);
    res.status(200).json(respond);
  }
});

router.post(`/${REST_PATH.upload}`, async (req, res) => {
  try {
    const base64Image = req.body.image;
    if (!base64Image) {
      res.status(200).json({ res: false, msg: 'No image provided' });
      return;
    }

    const sharpConfig: { format?: 'jpeg' | 'png' | 'webp'; quality?: number } = {
      format: 'webp',
      quality: 80,
    };

    const buffer = await sharp(Buffer.from(base64Image.split(',')[1], 'base64'))
      .toFormat(sharpConfig.format || 'webp', { quality: sharpConfig.quality || 80 })
      .toBuffer();

    if (storageType === 'cloudinary') {
      const folder = `${process.env.CLOUDINARY_BASE_FOLDER}${req.body.folder ? `/${req.body.folder}` : ''}`;
      const base64String = `data:image/webp;base64,${buffer.toString('base64')}`;
      cloudinary.v2.uploader.upload(base64String, { folder }, (error, result) => {
        if (error) res.status(200).json({ res: false, msg: error });
        else res.status(200).json({ res: true, msg: messages.updateSuccess, data: result });
      });
    } else {
      const folder = req.body.folder || '';
      const result = await BunnyCDN.upload({
        buffer,
        folder,
        ...bunnyCdnConfig,
      });

      const public_id = result.url?.split('/').pop() || '';
      const data: CloudinaryUploadedResult = {
        public_id,
        version: 0,
        signature: '',
        width: 0,
        height: 0,
        format: public_id.split('.').pop() || 'webp',
        resource_type: 'image',
        created_at: '',
        tags: [],
        pages: 0,
        bytes: 0,
        type: 'image',
        etag: '',
        placeholder: false,
        url: result.url || '',
        secure_url: result.url || '',
        access_control: [],
        original_filename: public_id,
        moderation: [],
        access_mode: '',
        context: {},
        metadata: {},
        colors: [],
      };
      res.status(200).json({ res: true, msg: messages.uploadSuccess, data });
    }
  } catch (error) {
    res.status(200).json({ res: false, msg: messages.uploadError, error });
  }
});

router.post(`/${REST_PATH.search}`, async (req, res) => {
  try {
    if (storageType === 'cloudinary') {
      cloudinary.v2.search
        .expression(
          `folder=${process.env.CLOUDINARY_BASE_FOLDER}${req.body.folder ? `/${req.body.folder}` : ''}`,
        )
        .execute()
        .then((result) => {
          res.status(200).json({ res: true, msg: messages.searchSuccess, data: result.resources });
        })
        .catch(() => {
          res.status(200).json({ res: false, msg: messages.searchError });
        });
    } else {
      const currentFolder = req.body.folder === '*' ? '' : req.body.folder;
      const result = await BunnyCDN.list({
        folder: currentFolder,
        configOverrides: bunnyCdnConfig,
      });
      const files = result.files
        ?.map((item) => {
          const resources: TUploadRespond = {
            access_control: null,
            access_mode: '',
            aspect_ratio: 0,
            asset_id: '',
            backup_bytes: 0,
            bytes: item.Length,
            created_at: item.DateCreated,
            created_by: { access_key: item.Guid },
            etag: item.Checksum,
            filename: item.ObjectName,
            folder: item.Path.replace(/\//g, ''),
            format: item.ContentType.split('/')[1] || '',
            height: 0,
            pixels: 0,
            public_id: item.ObjectName,
            resource_type: item.IsDirectory ? 'folder' : 'file',
            secure_url: item.Url,
            status: 'available',
            type: item.IsDirectory ? 'folder' : 'file',
            uploaded_at: item.DateCreated,
            uploaded_by: { access_key: '' },
            url: item.Url,
            version: 0,
            width: 0,
          };
          return resources;
        })
        .sort((a) => {
          return a.resource_type === 'folder' ? -1 : 1;
        });
      res.status(200).json({ res: true, msg: messages.searchSuccess, data: files });
    }
  } catch (error) {
    res.status(200).json({ res: false, msg: messages.searchError, error });
  }
});

router.post(`/${REST_PATH.remove}`, async (req, res) => {
  try {
    if (storageType === 'cloudinary') {
      cloudinary.v2.uploader.destroy(req.body.public_id, (error: any, result: any) => {
        if (error) res.status(200).json({ res: false, msg: messages.removeError });
        else res.status(200).json({ res: true, msg: messages.removeSuccess, data: result });
      });
    } else {
      const result = await BunnyCDN.deleteFile({
        ...bunnyCdnConfig,
        href: req.body.public_id,
      });
      if (result) res.status(200).json({ res: true, msg: messages.removeSuccess, data: result });
      else res.status(200).json({ res: false, msg: messages.removeError });
    }
  } catch (error) {
    res.status(200).json({ res: false, msg: messages.uploadError, error });
  }
});

router.post(`/${REST_PATH.removeMany}`, async (req, res) => {
  try {
    if (storageType === 'cloudinary') {
      cloudinary.v2.api.delete_resources(req.body.public_ids, (error, result) => {
        if (error) res.status(200).json({ res: false, msg: messages.removeError });
        else res.status(200).json({ res: true, msg: messages.removeSuccess, data: result });
      });
    } else {
      const results = await Promise.all(
        req.body.public_ids.map(async (public_id: string) => {
          return await BunnyCDN.deleteFile({
            ...bunnyCdnConfig,
            href: public_id,
          });
        }),
      );
      res.status(200).json({ res: true, msg: messages.removeSuccess, data: results });
    }
  } catch (error) {
    res.status(200).json({ res: false, msg: messages.uploadError, error });
  }
});

router.post(`/${REST_PATH.generateVideo}`, async (req, res) => {
  const PROJECT = process.env.GOOGLE_CLOUD_PROJECT;

  if (!PROJECT || PROJECT === 'your-gcp-project-id') {
    res.status(200).json({ res: false, msg: 'GOOGLE_CLOUD_PROJECT is required' });
    return;
  }

  const { image, prompt, seed } = req.body as { image?: string; prompt?: string; seed?: number };

  if (!image || !prompt) {
    res.status(200).json({ res: false, msg: 'image and prompt are required' });
    return;
  }

  let mimeType = 'image/png';
  let imageBytes = image;
  const parsedImage = extractImageFromDataUrl(image);
  if (parsedImage) {
    mimeType = parsedImage.mimeType;
    imageBytes = parsedImage.imageBytes;
  }
  imageBytes = imageBytes.replace(/\s+/g, '');

  const ai = new GoogleGenAI({
    vertexai: true,
    project: PROJECT,
    location: OMNI_LOCATION,
  });

  try {
    // 同步、不串流、不保存：影片本來就在最後一次送達，這是官方建議的最快組合。
    // 不可改用 background：完成後只保存 user_input，拿不到影片。
    console.log(`\nomni 模型：${OMNI_MODEL}, 種子: ${seed ?? '無'}`);
    const startedAt = Date.now();
    const ticker = setInterval(() => {
      process.stdout.write(`\r  …生成中（${Math.round((Date.now() - startedAt) / 1000)}s）`);
    }, 1000);

    let interaction: any;
    try {
      interaction = await ai.interactions.create(
        {
          model: OMNI_MODEL,
          input: [
            { type: 'image', data: imageBytes, mime_type: mimeType },
            { type: 'text', text: `強制生成9/16的直式影片。${prompt}` },
          ],
          response_format: [OMNI_VIDEO_FORMAT],
          stream: false,
          store: false,
          ...(seed !== undefined ? { generation_config: { seed } } : {}),
        },
        // SDK 預設遇到 5xx 會自動重送 4 次，每次都是一次完整生成，會重複計費並超過逾時
        { maxRetries: 0 },
      );
    } finally {
      clearInterval(ticker);
      process.stdout.write('\n');
    }

    const interactionId: string = interaction.id ?? '';
    const finalStatus: string = interaction.status ?? '';
    const steps: any[] = interaction.steps ?? [];
    const modelText = steps
      .filter((step) => step.type === 'model_output')
      .flatMap((step) => step.content ?? [])
      .map((content) => (content.type === 'text' ? content.text : ''))
      .join('');
    const { videoBytes, uri: videoUri } = extractOmniVideos(interaction).at(-1) ?? {};
    const failure = interaction.errors?.[0] ?? steps.find((step) => step.error)?.error;

    console.log(
      `影片生成完成（${((Date.now() - startedAt) / 1000).toFixed(1)}s，${interactionId}），開始處理結果…`,
    );

    if (failure) {
      console.log(failure);
      res.status(200).json(toOmniFailure(failure, interactionId));
      return;
    }

    if (!videoBytes && !videoUri) {
      console.log(`沒有影片，status=${finalStatus}，模型文字：${modelText}`);
      res.status(200).json({
        res: false,
        code: 'no_video',
        msg: modelText || `生成完成但沒有回傳影片（status: ${finalStatus || '未知'}）`,
        data: {
          operationName: interactionId,
          status: finalStatus,
          modelText,
          raiMediaFilteredCount: 0,
          raiMediaFilteredReasons: [],
        },
      });
      return;
    }

    if (videoBytes) {
      const baseLocalPath = process.env.SAVE_VIDEO_BASE_PATH
        ? path.resolve(process.env.SAVE_VIDEO_BASE_PATH)
        : path.resolve(process.cwd(), 'public', 'video');

      const { fileName: finalFileName, dateFolder } = createSortableRandomFileName('mp4');
      const outputDir = path.join(baseLocalPath, dateFolder);
      await fs.mkdir(outputDir, { recursive: true });
      const filePath = path.join(outputDir, finalFileName);
      writeFileSync(filePath, Buffer.from(videoBytes, 'base64'));

      res.status(200).json({
        res: true,
        msg: '影片生成成功',
        data: {
          operationName: interactionId,
          baseLocalPath,
          subfolder: dateFolder,
          fileName: finalFileName,
          filePath,
          localPath: toPublicPath(filePath),
          relativePath: path.relative(process.cwd(), filePath),
        },
      });
      return;
    }

    res.status(200).json({
      res: true,
      msg: '影片生成成功（Cloud Storage）',
      data: { operationName: interactionId, uri: videoUri },
    });
  } catch (error) {
    console.log(error);

    res.status(200).json(toOmniFailure(error));
  }
});

const uploadVideoToBunnyCDN = async (videoLocalPath: string) => {
  const videoBuffer = await fs.readFile(videoLocalPath);
  const fileName = path.basename(videoLocalPath);
  const storageZone = bunnyCdnConfig.storageZone;
  const accessKey = bunnyCdnConfig.password;
  const regionHost = bunnyCdnConfig.region
    ? `${bunnyCdnConfig.region}.storage.bunnycdn.com`
    : 'storage.bunnycdn.com';
  const folder = bunnyCdnConfig.folderName.replace(/^\/+|\/+$/g, '');
  const objectPath = [folder, fileName]
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');

  const uploadUrl = `https://${regionHost}/${storageZone}/${objectPath}`;
  console.log('影片上傳中...');

  try {
    const response = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        AccessKey: accessKey,
        'Content-Type': 'video/mp4',
        'Content-Length': videoBuffer.length.toString(),
      },
      body: videoBuffer,
    });

    if (response.status !== 201) {
      const errorText = await response.text();
      throw new Error(`BunnyCDN upload failed: ${response.status} ${errorText}`);
    }

    const url = `https://${storageZone}.b-cdn.net/${objectPath}`;
    return {
      url,
      public_id: fileName,
      localPath: videoLocalPath,
    };
  } catch (error) {
    console.error('Error uploading video to BunnyCDN:', error);
    throw error;
  }
};

router.post(`/${REST_PATH.uploadLocalVideo}`, async (req, res) => {
  try {
    const { relativePath } = req.body as { relativePath?: string };
    if (!relativePath) {
      res.status(200).json({ res: false, msg: 'relativePath is required' });
      return;
    }

    const absoluteVideoPath = path.resolve(relativePath);
    const uploadResult = await uploadVideoToBunnyCDN(absoluteVideoPath);

    res.status(200).json({
      res: true,
      msg: '影片上傳成功',
      data: uploadResult,
    });
  } catch (error) {
    res.status(200).json({ res: false, msg: '影片上傳失敗', error });
  }
});

router.post(`/${REST_PATH.getVideoOperation}`, async (req, res) => {
  const PROJECT = process.env.GOOGLE_CLOUD_PROJECT;

  if (!PROJECT || PROJECT === 'your-gcp-project-id') {
    res.status(200).json({ res: false, msg: 'GOOGLE_CLOUD_PROJECT is required' });
    return;
  }

  const { operationName } = req.body as { operationName?: string };
  if (!operationName) {
    res.status(200).json({ res: false, msg: 'operationName is required' });
    return;
  }

  try {
    const ai = new GoogleGenAI({
      vertexai: true,
      project: 'omni-506202',
      location: 'global',
      httpOptions: { headers: { 'Api-Revision': '2026-05-20' } },
    });

    const interaction: any = await ai.interactions.get(operationName);

    if (['in_progress', 'requires_action', 'queued'].includes(interaction.status)) {
      res.status(200).json({
        res: true,
        msg: '影片仍在生成中',
        data: { operationName, done: false },
      });
      return;
    }

    if (interaction.status !== 'completed') {
      res.status(200).json({
        res: false,
        msg: '影片生成失敗',
        error: interaction.status,
        data: { operationName, done: true },
      });
      return;
    }

    const videos = extractOmniVideos(interaction);
    if (videos.length === 0) {
      res.status(200).json({
        res: false,
        msg: '生成完成但沒有回傳影片（可能被安全策略過濾）',
        data: {
          operationName,
          done: true,
          raiMediaFilteredCount: 0,
          raiMediaFilteredReasons: [],
        },
      });
      return;
    }

    for (const [i, v] of videos.entries()) {
      const bytes = v.videoBytes;
      const uri = v.uri;

      if (bytes) {
        const baseLocalPath = process.env.SAVE_VIDEO_BASE_PATH
          ? path.resolve(process.env.SAVE_VIDEO_BASE_PATH)
          : path.resolve(process.cwd(), 'public', 'saved-video');
        const { fileName: finalFileName, dateFolder } = createSortableRandomFileName('mp4');
        const outputDir = path.join(baseLocalPath, dateFolder);
        await fs.mkdir(outputDir, { recursive: true });
        const filePath = path.join(outputDir, finalFileName);

        writeFileSync(filePath, Buffer.from(bytes, 'base64'));
        res.status(200).json({
          res: true,
          msg: '影片生成成功',
          data: {
            index: i,
            operationName,
            done: true,
            baseLocalPath,
            subfolder: dateFolder,
            fileName: finalFileName,
            filePath,
            bytes: Buffer.byteLength(bytes, 'base64'),
          },
        });
        return;
      }

      if (uri) {
        res.status(200).json({
          res: true,
          msg: '影片生成成功（Cloud Storage）',
          data: {
            index: i,
            operationName,
            done: true,
            uri,
          },
        });
        return;
      }
    }

    res.status(200).json({
      res: false,
      msg: '影片生成完成，但沒有可儲存的 videoBytes 或 uri',
      data: { operationName, done: true },
    });
  } catch (error) {
    res.status(200).json({
      res: false,
      msg: '查詢影片任務失敗',
      error,
      data: { operationName },
    });
  }
});

router.post(`/${REST_PATH.saveImage}`, async (req, res) => {
  try {
    const { image } = req.body as { image?: string };

    if (!image) {
      res.status(200).json({ res: false, msg: 'image is required' });
      return;
    }

    let mimeType = 'image/png';
    let imageBytes = image;

    const parsed = extractImageFromDataUrl(image);
    if (parsed) {
      mimeType = parsed.mimeType;
      imageBytes = parsed.imageBytes;
    }

    const extension = getExtensionByMimeType(mimeType);
    const { fileName: finalFileName, dateFolder } = createSortableRandomFileName(extension);

    const baseLocalPath = process.env.SAVE_IMAGE_BASE_PATH
      ? path.resolve(process.env.SAVE_IMAGE_BASE_PATH)
      : path.resolve(process.cwd(), 'saved-images');

    const outputDir = path.join(baseLocalPath, dateFolder);
    await fs.mkdir(outputDir, { recursive: true });

    const filePath = path.join(outputDir, finalFileName);
    const buffer = Buffer.from(imageBytes, 'base64');
    await fs.writeFile(filePath, buffer);

    res.status(200).json({
      res: true,
      msg: 'Save image successful',
      data: {
        baseLocalPath,
        subfolder: dateFolder,
        fileName: finalFileName,
        filePath,
        mimeType,
        bytes: buffer.byteLength,
      },
    });
  } catch (error) {
    res.status(200).json({ res: false, msg: 'Save image failed', error });
  }
});

router.post(`/${REST_PATH.tracking}`, async (req, res) => {
  const connection = await connect();
  if (!connection.res) {
    res.status(200).json({ res: false, msg: messages.connectError });
  } else {
    const { collection, data } = req.body as {
      collection: string;
      data: Omit<Extract<TType, { pageName: string }>, 'timestamp' | 'count'>;
    };

    if (!collection || !data) {
      res.status(200).json({ res: false, msg: 'Collection and data are required' });
      return;
    }

    const dateNow = new Date();
    const dateKey = dateNow.toISOString().slice(0, 10);

    type MatchedType = Extract<TType, { pageName: string }> & {
      _id: any;
      count: Record<string, number>;
    };

    const dataFromDb = await select({ collection });
    const existingData = dataFromDb.data as Extract<TType, { pageName: string }>[];
    const matched = existingData.find(
      (item) => item.pageName === data.pageName && item.type === data.type,
    ) as MatchedType | undefined;

    if (!matched) {
      const newData = {
        ...data,
        timestamp: dateNow.toISOString(),
        count: { [dateKey]: 1 },
      };
      const response = await insert({ collection, data: newData });
      res.status(200).json({ ...response, msg: newData.pageName });
    } else {
      const normalizedCount = Object.entries(
        (matched.count || {}) as Record<string, number>,
      ).reduce(
        (acc, [key, value]) => {
          const normalizedKey = key.includes('T') ? key.slice(0, 10) : key;
          const normalizedValue = Number(value) || 0;
          acc[normalizedKey] = (acc[normalizedKey] || 0) + normalizedValue;
          return acc;
        },
        {} as Record<string, number>,
      );

      const updatedCount = {
        ...normalizedCount,
        [dateKey]: (normalizedCount[dateKey] || 0) + 1,
      };
      const response = await update({
        collection,
        data: { _id: matched._id, data: { count: updatedCount } },
      });
      res.status(200).json({ ...response, msg: matched.pageName });
    }
  }
});

app.use('/api/', router);

export const handler = serverless(app);
