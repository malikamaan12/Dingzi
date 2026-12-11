import { useState, useId } from "react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { optimizeImageBeforeUpload, type ImageOptimizePreset } from "@/lib/imageOptimizer";

interface ObjectUploaderProps {
  maxFileSize?: number;
  accept?: string;
  preset?: ImageOptimizePreset;
  onGetUploadParameters: () => Promise<{
    method: "PUT";
    url: string;
  }>;
  onComplete?: (result: any) => void;
  buttonClassName?: string;
  children: ReactNode;
}

export function ObjectUploader({
  maxFileSize = 5242880,
  accept = "image/png,image/jpeg,image/gif,image/webp",
  preset = "cover",
  onGetUploadParameters,
  onComplete,
  buttonClassName,
  children,
}: ObjectUploaderProps) {
  const [uploading, setUploading] = useState(false);
  const { toast } = useToast();
  const inputId = useId();

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    setUploading(true);
    try {
      const optimized = await optimizeImageBeforeUpload(file, { preset });
      if (optimized.size > maxFileSize) {
        toast({
          title: "File too large",
          description: `Maximum file size is ${(maxFileSize / 1024 / 1024).toFixed(0)}MB`,
          variant: "destructive",
        });
        return;
      }
      const { method, url } = await onGetUploadParameters();

      const response = await fetch(url, {
        method,
        body: optimized,
        headers: {
          "Content-Type": optimized.type,
        },
      });

      if (!response.ok) {
        let errMessage = "Upload failed";
        try {
          const payload = await response.json();
          if (payload?.message) errMessage = payload.message;
        } catch {
          // ignore non-json
        }
        throw new Error(errMessage);
      }

      await onComplete?.({
        successful: [{
          uploadURL: url.split("?")[0],
          type: optimized.type,
          name: optimized.name,
        }],
      });

      toast({
        title: "Upload successful",
        description: "Your file has been uploaded",
      });
    } catch (error) {
      console.error("Upload error:", error);
      toast({
        title: "Upload failed",
        description: error instanceof Error ? error.message : "Failed to upload file. Please try again.",
        variant: "destructive",
      });
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  return (
    <div>
      <input
        type="file"
        id={inputId}
        className="hidden"
        onChange={handleFileSelect}
        accept={accept}
        disabled={uploading}
      />
      <Button
        type="button"
        onClick={() => document.getElementById(inputId)?.click()}
        className={buttonClassName}
        data-testid="button-upload"
        disabled={uploading}
      >
        {uploading ? "Uploading..." : children}
      </Button>
    </div>
  );
}
