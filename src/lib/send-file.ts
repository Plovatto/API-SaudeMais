import type { Response } from 'express';

export const sendFile = (res: Response, mediaType: string, fileName: string, body: string | Buffer) => {
  res.type(mediaType).attachment(fileName).send(body);
};
